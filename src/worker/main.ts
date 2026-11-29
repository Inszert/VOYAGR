import { getEnv } from '@/lib/env';
import { getLogger } from '@/lib/logger';
import { getRepositories } from '@/db';
import { checkSchema } from '@/db/schema-check';
import { createQueueDriver } from '@/queue';
import { createCacheRefreshHandler, startCacheRefresh } from '@/cache/refresh';
import { createFlightsRefreshHandler } from '@/liteapi-snapshot/flights-job';
import { createSnapshotRefreshHandler } from '@/liteapi-snapshot/job';
import { startSnapshotScheduler, type SnapshotScheduler } from '@/liteapi-snapshot/schedule';
import {
  createNightlyCleanupHandler,
  NIGHTLY_CLEANUP_JOB,
  startNightlyCleanupScheduler,
  type NightlyCleanupScheduler,
} from '@/jobs/nightly-cleanup';
import {
  createRefreshStaleFlightsHandler,
  flightRefreshEnabled,
  REFRESH_STALE_FLIGHTS_JOB,
  startRefreshStaleScheduler,
  type RefreshStaleScheduler,
} from '@/jobs/refresh-stale-flights';
import {
  createSeedHomeFlightsHandler,
  SEED_HOME_FLIGHTS_JOB,
  startSeedHomeScheduler,
  type SeedHomeScheduler,
} from '@/jobs/seed-home-flights';
import { createMcpClient, type McpClient } from '@/providers/mcp/client';
import { getCacheStore } from '@/cache';
import { createKiwiMcpFlightProvider } from '@/providers/flights/kiwi-mcp';
import { KiwiReadPath } from '@/providers/flights/kiwi-read-path';
import { createRefreshHandler } from '@/watches/refresh';
import { getEmailProvider } from '@/email/registry';
import { createDeliveryHandler } from '@/notifications/deliver';
import { startScheduler, sweepDueWatches, type SchedulerHandle } from '@/watches/scheduler';
import { startMaintenance, type MaintenanceHandle, type MaintenanceOptions } from './maintenance';
import type { QueueDriver } from '@/queue/types';

/**
 * The background worker.
 *
 * Two jobs in one process: a scheduler that notices which watches are due, and
 * a consumer that refreshes them. They are separate concerns joined by the
 * queue, so splitting them into two processes later is a deployment change
 * rather than a code change.
 *
 * Deliberately a plain Node entry point rather than anything Next-specific. A
 * worker has no request, no response and no rendering, and running it inside
 * the web server would tie the monitoring loop's uptime to the website's.
 */

const log = getLogger('worker.main');

export interface WorkerHandle {
  readonly queue: QueueDriver;
  readonly scheduler: SchedulerHandle;
  readonly maintenance: MaintenanceHandle;
  /** Null unless `LITEAPI_SNAPSHOT_ENABLED` is on and a key is set. */
  readonly liteapiSnapshot: SnapshotScheduler | null;
  readonly nightlyCleanup: NightlyCleanupScheduler;
  /** Null unless the stale flight refresh is switched on (FLIGHT_REFRESH_ENABLED). */
  readonly staleFlights: RefreshStaleScheduler | null;
  /** Null unless the flight refresh is switched on: the launch-destination price seed. */
  readonly seedHomeFlights: SeedHomeScheduler | null;
  stop(): Promise<void>;
}

export interface WorkerOptions {
  /** How often to look for due watches. Not how often a watch runs. */
  readonly schedulerIntervalMs?: number;
  /** Sweep once immediately, so a restart picks up what is already overdue. */
  readonly sweepOnStart?: boolean;
  readonly maintenance?: MaintenanceOptions;
}

export async function startWorker(options: WorkerOptions = {}): Promise<WorkerHandle> {
  // Resolved now so a missing email setting is logged at startup, not on the
  // first mail. It does not stop the worker: price refresh must keep running.
  getEmailProvider();

  const repositories = getRepositories();
  const queue = createQueueDriver();

  queue.register('travel-watch.refresh', createRefreshHandler({ repositories, queue }));
  queue.register('notification.deliver', createDeliveryHandler({ repositories }));
  queue.register('cache.refresh', createCacheRefreshHandler());
  // Registered whatever the flag says: with it off the handler records "disabled" and returns
  // before it builds a client, so a stray job costs nothing.
  queue.register(
    'liteapi.snapshot.refresh',
    createSnapshotRefreshHandler({ repositories, env: getEnv() }),
  );

  queue.register(NIGHTLY_CLEANUP_JOB, createNightlyCleanupHandler({ repositories }));

  // The flights job is registered only with the flag: with it off nothing can enqueue or run one.
  if (getEnv().LITEAPI_SNAPSHOT_ENABLED) {
    queue.register(
      'liteapi.flights.refresh',
      createFlightsRefreshHandler({ repositories, env: getEnv() }),
    );
  }

  // The stale flight refresh builds its Kiwi client on the first run, so a worker with the job off
  // (or one with nothing stale) opens none. The handler is always registered; only the scheduler
  // is conditional.
  let staleFlightsProvider: ReturnType<typeof createKiwiMcpFlightProvider> | null = null;
  queue.register(
    REFRESH_STALE_FLIGHTS_JOB,
    createRefreshStaleFlightsHandler({
      repositories,
      readPath: () => {
        staleFlightsProvider ??= createKiwiMcpFlightProvider();
        return new KiwiReadPath({
          provider: staleFlightsProvider,
          cache: getCacheStore(),
          repository: repositories.kiwiOffers,
        });
      },
    }),
  );

  // The home seed builds its MCP client on the first call, so a run with nothing to ask opens none.
  let seedClient: McpClient | null = null;
  queue.register(
    SEED_HOME_FLIGHTS_JOB,
    createSeedHomeFlightsHandler({
      repositories,
      client: () =>
        (seedClient ??= createMcpClient({
          dailyBudget: getEnv().KIWI_MCP_DAILY_BUDGET,
          refreshDailyBudget: getEnv().KIWI_REFRESH_DAILY_BUDGET,
        })),
    }),
  );

  await queue.start();

  // A restart must not wait a full interval before noticing work that fell due
  // while the process was down.
  if (options.sweepOnStart !== false) {
    const swept = await sweepDueWatches({ repositories, queue });
    log.info({ ...swept }, 'initial sweep complete');
  }

  const scheduler = startScheduler(
    { repositories, queue },
    { intervalMs: options.schedulerIntervalMs },
  );

  // Housekeeping lives with the worker because it is the only process that is
  // supposed to be long-running. Putting it in the web server would mean it
  // ran once per instance, or not at all on a serverless one.
  const maintenance = startMaintenance({ repositories }, options.maintenance);

  // Re-prices what the front pages show, so a page reads instead of calling.
  const cacheRefresh = startCacheRefresh(queue, getEnv().PRICE_REFRESH_MINUTES, {
    runOnStart: options.sweepOnStart,
    discoveryEnabled: getEnv().DISCOVERY_REFRESH_ENABLED,
    placesIntervalHours: getEnv().PLACES_REFRESH_HOURS,
  });

  // Our own LiteAPI hotel snapshot, on a schedule. Off unless the flag is set and a key exists:
  // with it off no scheduler starts, and nothing here can reach the vendor.
  const env = getEnv();
  let liteapiSnapshot: SnapshotScheduler | null = null;
  if (env.LITEAPI_SNAPSHOT_ENABLED && env.LITEAPI_API_KEY) {
    liteapiSnapshot = startSnapshotScheduler(
      { queue, repository: repositories.liteapiSnapshot },
      {
        refreshesPerDay: env.LITEAPI_SNAPSHOT_REFRESHES_PER_DAY,
        guestNationality: env.LITEAPI_GUEST_NATIONALITY,
        origins: env.LITEAPI_SNAPSHOT_ORIGINS,
      },
    );
  } else if (env.LITEAPI_SNAPSHOT_ENABLED) {
    log.warn('LITEAPI_SNAPSHOT_ENABLED is set but LITEAPI_API_KEY is not: no snapshot refresh.');
  }

  // Once a day at a fixed UTC hour; touches only our own database, never a provider.
  const nightlyCleanup = startNightlyCleanupScheduler(queue, { hourUtc: env.CLEANUP_UTC_HOUR });

  let staleFlights: RefreshStaleScheduler | null = null;
  let seedHomeFlights: SeedHomeScheduler | null = null;
  if (flightRefreshEnabled(env.FLIGHT_REFRESH_ENABLED, env.NODE_ENV)) {
    seedHomeFlights = startSeedHomeScheduler(queue, { everyHours: env.FLIGHT_REFRESH_EVERY_HOURS });
    staleFlights = startRefreshStaleScheduler(queue, {
      everyHours: env.FLIGHT_REFRESH_EVERY_HOURS,
    });
  } else {
    log.info('stale flight refresh is off (FLIGHT_REFRESH_ENABLED)');
  }

  if (!getEnv().REDIS_URL) {
    // Without Redis the worker fills its own memory and no page ever sees it.
    log.warn('REDIS_URL is not set: cache refreshes are not shared with the web server.');
  }

  log.info({ queue: queue.name, backend: repositories.backend }, 'worker started');

  return {
    queue,
    scheduler,
    maintenance,
    liteapiSnapshot,
    nightlyCleanup,
    staleFlights,
    seedHomeFlights,
    async stop() {
      staleFlights?.stop();
      seedHomeFlights?.stop();
      await seedClient?.close().catch(() => undefined);
      scheduler.stop();
      liteapiSnapshot?.stop();
      nightlyCleanup.stop();
      cacheRefresh.stop();
      maintenance.stop();
      await queue.stop();
      await staleFlightsProvider?.close().catch(() => undefined);
      log.info('worker stopped');
    },
  };
}

/**
 * Run as a process.
 *
 * Kept out of `startWorker` so a test can start and stop a worker without
 * installing signal handlers or ending the process.
 */
export async function runWorkerProcess(): Promise<void> {
  const env = getEnv();

  if (env.QUEUE_DRIVER === 'memory') {
    // Worth saying out loud: an in-process queue inside a standalone worker
    // means the website enqueues into a queue this process cannot see.
    log.warn(
      'QUEUE_DRIVER=memory: this worker has its own in-process queue and shares nothing with the web server. Set QUEUE_DRIVER=bullmq.',
    );
  }

  // A worker on a database without its tables fails every job one at a time. Say so once and stop.
  const schema = await checkSchema();
  if (schema && schema.missing.length > 0) {
    log.error(
      { database: schema.database, schema: schema.schema, missing: schema.missing },
      'database is missing tables the migrations create; refusing to start',
    );
    process.exit(1);
  }

  const worker = await startWorker();
  let stopping = false;

  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;

    log.info({ signal }, 'shutting down');

    // In-flight jobs are allowed to finish; BullMQ returns anything unfinished
    // to the queue, so a restart resumes rather than loses work.
    void worker
      .stop()
      .catch((error: unknown) => log.error({ err: error }, 'shutdown failed'))
      .finally(() => process.exit(0));
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
