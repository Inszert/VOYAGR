import { isHomeRoute } from '@/core/home-airports';
import type { IsoDate, IsoDateTime } from '@/core/trip/types';
import type { KiwiOffersRow, Repositories } from '@/db/repository';
import { getLogger } from '@/lib/logger';
import { runAsRefresh } from '@/providers/mcp/purpose';
import type { KiwiLookup, KiwiLookupResult } from '@/providers/flights/kiwi-read-path';
import type { Job, JobHandler, QueueDriver } from '@/queue/types';

/**
 * `flights.refresh-stale`: the worker re-fetches the stored home-route flight rows whose fetch time
 * is older than 24 hours, oldest first, until none are left, the refresh budget is spent or the
 * run's time limit is reached. It runs only in the worker and never blocks a page.
 *
 * Every number comes from the stored row and the Kiwi answer; this file decides only which row is
 * next. Age is judged from the clock passed in. After a batch the stale list is read again and the
 * run goes on at once, not at the next scheduled window. One live lookup per row per run: a row
 * already tried is not tried twice, so a row that stays stale cannot loop.
 */

export const REFRESH_STALE_FLIGHTS_JOB = 'flights.refresh-stale' as const;

/** A stored row older than this is refreshed. */
export const STALE_FLIGHT_AGE_MS = 24 * 60 * 60_000;
/** One run stops after this long, however many rows are left. */
export const REFRESH_RUN_LIMIT_MS = 20 * 60_000;

const HOUR_MS = 3_600_000;
const log = getLogger('jobs.refresh-stale-flights');

/** The one method of the read path this job uses. A test supplies a fake. */
export interface StaleFlightReadPath {
  lookup(lookup: KiwiLookup): Promise<KiwiLookupResult>;
}

export type RefreshStopReason = 'empty' | 'done' | 'budget' | 'time-limit';

export interface RefreshStaleResult {
  readonly stale: number;
  readonly attempted: number;
  readonly refreshed: number;
  readonly stopped: RefreshStopReason;
}

export interface RefreshStaleDeps {
  readonly repositories: Pick<Repositories, 'kiwiOffers'>;
  /** Built on first use so a worker with the job off opens no client. */
  readonly readPath: () => StaleFlightReadPath;
  readonly now?: () => number;
  readonly timeLimitMs?: number;
}

/** Off in production unless set; on in development; off under test. */
export function flightRefreshEnabled(
  flag: boolean | undefined,
  nodeEnv: 'development' | 'test' | 'production',
): boolean {
  return flag ?? nodeEnv === 'development';
}

function today(now: number): IsoDate {
  return new Date(now).toISOString().slice(0, 10);
}

function lookupOf(row: KiwiOffersRow): KiwiLookup {
  return {
    origin: row.origin,
    destination: row.destination,
    departureDate: row.departureDate,
    returnDate: row.returnDate,
    adults: row.adults,
    currency: row.currency,
  };
}

function keyOf(row: KiwiOffersRow): string {
  return [
    row.origin,
    row.destination,
    row.departureDate,
    row.returnDate,
    row.adults,
    row.currency,
  ].join('|');
}

export async function runRefreshStaleFlights(deps: RefreshStaleDeps): Promise<RefreshStaleResult> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const limitMs = deps.timeLimitMs ?? REFRESH_RUN_LIMIT_MS;

  /** Rows already tried in this run: one live lookup per row per run, even if it stays stale. */
  const tried = new Set<string>();
  let stale = 0;
  let attempted = 0;
  let refreshed = 0;
  let stopped: RefreshStopReason = 'done';
  let path: StaleFlightReadPath | undefined;

  // A batch is one listing of the stale rows. When it is finished the list is read again, and the
  // run goes on while it holds a row not yet tried, instead of waiting for the next window.
  for (let batch = 1; ; batch += 1) {
    const cutoff: IsoDateTime = new Date(now() - STALE_FLIGHT_AGE_MS).toISOString();
    const day = today(now());

    const rows = (await deps.repositories.kiwiOffers.listObservedBefore(cutoff)).filter(
      // A trip that has already left is the nightly cleanup's, not worth a live call.
      (row) =>
        isHomeRoute(row.origin, row.destination) &&
        row.departureDate >= day &&
        !tried.has(keyOf(row)),
    );

    if (rows.length === 0) {
      if (batch === 1) {
        log.info('no stored flight rows are older than 24 hours; nothing to refresh');
        return { stale: 0, attempted: 0, refreshed: 0, stopped: 'empty' };
      }
      break;
    }

    stale += rows.length;
    const readPath = (path ??= deps.readPath());

    for (const row of rows) {
      if (now() - startedAt >= limitMs) {
        stopped = 'time-limit';
        break;
      }

      tried.add(keyOf(row));
      attempted += 1;
      let result: KiwiLookupResult;
      try {
        result = await runAsRefresh(() => readPath.lookup(lookupOf(row)));
      } catch (error) {
        log.warn({ err: error }, 'a stored flight row could not be refreshed; going on');
        continue;
      }

      if (result.status !== 'no_data' && result.source === 'mcp') refreshed += 1;

      const error = result.error;
      if (error && error.context['budgetSpent'] === 'refresh') {
        stopped = 'budget';
        log.warn(
          {
            limiter: 'mcp.refresh',
            callsUsed: attempted - 1,
            resetInSeconds: error.retryAfterSeconds,
            resetAt:
              error.retryAfterSeconds === null
                ? null
                : new Date(now() + error.retryAfterSeconds * 1000).toISOString(),
          },
          `refresh budget mcp.refresh is spent after ${attempted - 1} calls; stopping the run`,
        );
        break;
      }
    }

    if (stopped !== 'done') break;
  }

  if (stopped === 'time-limit') {
    log.info(
      { stale, attempted, refreshed, limitMs },
      'run time limit reached; the rest waits for the next run',
    );
  } else if (stopped === 'done') {
    log.info({ stale, attempted, refreshed }, 'stale flight rows refreshed; none are left');
  }

  return { stale, attempted, refreshed, stopped };
}

export function createRefreshStaleFlightsHandler(
  deps: RefreshStaleDeps,
): JobHandler<typeof REFRESH_STALE_FLIGHTS_JOB> {
  return async (_job: Job<typeof REFRESH_STALE_FLIGHTS_JOB>) => {
    await runRefreshStaleFlights(deps);
  };
}

export interface RefreshStaleScheduler {
  /** Enqueue one run for the current window; false when the window already has one. */
  tick(): Promise<boolean>;
  stop(): void;
}

export interface RefreshStaleSchedulerOptions {
  readonly everyHours: number;
  readonly now?: () => number;
  /** 0..1, injectable; the first run is delayed by up to a tenth of the interval. */
  readonly random?: () => number;
}

/**
 * Enqueue a run every `everyHours`, the first after a random delay of up to a tenth of the interval
 * so several restarts in a row do not stack. The dedupe key is the window, so a pending run is
 * never doubled.
 */
export function startRefreshStaleScheduler(
  queue: Pick<QueueDriver, 'enqueue'>,
  options: RefreshStaleSchedulerOptions,
): RefreshStaleScheduler {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const intervalMs = options.everyHours * HOUR_MS;

  const tick = async (): Promise<boolean> => {
    const round = String(Math.floor(now() / intervalMs));
    try {
      await queue.enqueue(
        REFRESH_STALE_FLIGHTS_JOB,
        { round },
        { attempts: 1, dedupeKey: `${REFRESH_STALE_FLIGHTS_JOB}:${round}` },
      );
      return true;
    } catch (error) {
      log.error({ err: error }, 'could not enqueue the stale flight refresh');
      return false;
    }
  };

  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(
    () => {
      void tick();
      interval = setInterval(() => void tick(), intervalMs);
      interval.unref?.();
    },
    Math.floor(random() * intervalMs * 0.1),
  );
  first.unref?.();

  log.info({ everyHours: options.everyHours }, 'stale flight refresh scheduled');

  return {
    tick,
    stop: () => {
      clearTimeout(first);
      if (interval) clearInterval(interval);
    },
  };
}
