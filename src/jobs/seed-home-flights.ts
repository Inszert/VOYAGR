import type { FlightOffer, IsoDate } from '@/core/trip/types';
import type { Repositories } from '@/db/repository';
import { LAUNCH_SET } from '@/discovery/launch-set';
import { getLogger } from '@/lib/logger';
import {
  KIWI_ANSWER_ATTEMPTS,
  mapReturnItinerary,
  parseSearchFlight,
  toKiwiDate,
} from '@/providers/flights/kiwi-mcp';
import { KIWI_OFFERS_SCHEMA_VERSION } from '@/providers/flights/kiwi-read-path';
import type { McpClient } from '@/providers/mcp/client';
import { runAsRefresh } from '@/providers/mcp/purpose';
import { storeRealPairs } from '@/search/best-options-loader';
import type { Job, JobHandler, QueueDriver } from '@/queue/types';
/** The seed stores trips a traveller can make with one transfer at most. */
const SEED_MAX_STOPS = 1;

/** Stops in the longer direction: a leg of n segments has n - 1 stops. */
function stopsOf(offer: FlightOffer): number {
  const out = offer.outbound.segments.length - 1;
  const back = offer.inbound ? offer.inbound.segments.length - 1 : 0;
  return Math.max(out, back);
}

/**
 * `flights.seed-home`: fills stored prices for the launch destinations so the home page's
 * "Popular right now" has more than the three places someone happened to search.
 *
 * The same request the Explore best-options call makes: one origin, a comma list of destinations,
 * `one_for_city`, a departure range and a nights range, one traveller, EUR. Each answer is stored
 * one row per real pair with `storeRealPairs`, the path the Explore pages use, so the stored
 * Popular loader reads it with no change. Nothing is priced here; every amount is Kiwi's own.
 *
 * Calls go through the existing MCP client (it paces them) inside `runAsRefresh`, so they spend
 * the refresh budget and never the web one. When that budget is spent the run stops, once.
 */

export const SEED_HOME_FLIGHTS_JOB = 'flights.seed-home' as const;

export const SEED_ORIGINS: readonly string[] = ['KSC', 'BUD'];
/** Destinations per Kiwi call. */
export const SEED_BATCH_SIZE = 6;
/** A stored row younger than this is not asked for again. */
export const SEED_FRESH_MS = 12 * 3_600_000;

export interface SeedWindow {
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly nights: number;
  readonly passengers: number;
  readonly currency: string;
}

/** August 2027, a week away, one traveller, EUR: the window Explore and the home page default to. */
export const DEFAULT_SEED_WINDOW: SeedWindow = {
  from: '2027-08-01',
  to: '2027-08-31',
  nights: 7,
  passengers: 1,
  currency: 'EUR',
};

const log = getLogger('jobs.seed-home-flights');

export type SeedStopReason = 'done' | 'budget';

export interface SeedHomeResult {
  readonly calls: number;
  readonly stored: number;
  readonly skipped: number;
  readonly failedBatches: number;
  readonly stopped: SeedStopReason;
}

export interface SeedHomeDeps {
  readonly repositories: Pick<Repositories, 'kiwiOffers'>;
  /** Built on first use, so a worker with the job off opens no client. */
  readonly client: () => McpClient;
  readonly now?: () => number;
  readonly window?: SeedWindow;
  readonly origins?: readonly string[];
  readonly destinations?: readonly string[];
}

function batches<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function runSeedHomeFlights(deps: SeedHomeDeps): Promise<SeedHomeResult> {
  const now = deps.now ?? Date.now;
  const window = deps.window ?? DEFAULT_SEED_WINDOW;
  const origins = deps.origins ?? SEED_ORIGINS;
  const places = [...new Set(deps.destinations ?? LAUNCH_SET)];
  const currency = window.currency.toUpperCase();

  let calls = 0;
  let stored = 0;
  let skipped = 0;
  let failedBatches = 0;
  let stopped: SeedStopReason = 'done';
  let client: McpClient | undefined;

  for (const origin of origins) {
    // A pair with a row for these dates seen in the last 12 hours is not asked for again.
    const rows = await deps.repositories.kiwiOffers.listForOrigins({
      origins: [origin],
      adults: window.passengers,
      currency,
      departFrom: window.from,
      departTo: window.to,
    });
    const cutoff = now() - SEED_FRESH_MS;
    const fresh = new Set(
      rows
        .filter(
          (row) =>
            row.schemaVersion === KIWI_OFFERS_SCHEMA_VERSION &&
            Date.parse(row.observedAt) >= cutoff,
        )
        .map((row) => row.destination),
    );
    const wanted = places.filter((code) => code !== origin && !fresh.has(code));
    skipped += places.filter((code) => code !== origin).length - wanted.length;

    for (const batch of batches(wanted, SEED_BATCH_SIZE)) {
      const args = {
        flyFrom: origin,
        flyTo: batch.join(','),
        departureDate: toKiwiDate(window.from),
        departureDateTo: toKiwiDate(window.to),
        nights_in_dst_from: window.nights,
        nights_in_dst_to: window.nights,
        one_for_city: true,
        max_sector_stopovers: SEED_MAX_STOPS,
        adults: window.passengers,
        currency,
        sort: 'price',
      };

      let items: FlightOffer[] | null = null;
      for (let attempt = 1; attempt <= KIWI_ANSWER_ATTEMPTS && !items; attempt += 1) {
        client ??= deps.client();
        calls += 1;
        const called = await runAsRefresh(() =>
          (client as McpClient).callTool('search-flight', args),
        );
        if (!called.ok) {
          if (called.error.context['budgetSpent'] === 'refresh') {
            stopped = 'budget';
            break;
          }
          continue;
        }
        const observedAt = new Date(now()).toISOString();
        const parsed = parseSearchFlight<FlightOffer>(
          called.value.text,
          observedAt,
          mapReturnItinerary,
        );
        if (!('failed' in parsed)) {
          // Only trips with at most SEED_MAX_STOPS stops per direction are stored (the owner: one transfer).
          items = parsed.items.filter((offer) => stopsOf(offer) <= SEED_MAX_STOPS);
          stored += await storeRealPairs(
            deps.repositories.kiwiOffers,
            items,
            window.passengers,
            observedAt,
          );
        } else if (parsed.failed !== 'server_error') {
          break;
        }
      }
      if (stopped === 'budget') break;
      if (!items) failedBatches += 1;
    }
    if (stopped === 'budget') break;
  }

  if (stopped === 'budget') {
    log.warn(
      { calls, stored },
      `refresh budget mcp.refresh is spent after ${calls - 1} calls; stopping the home seed`,
    );
  } else {
    log.info({ calls, stored, skipped, failedBatches }, 'home flight seed finished');
  }
  return { calls, stored, skipped, failedBatches, stopped };
}

export function createSeedHomeFlightsHandler(
  deps: SeedHomeDeps,
): JobHandler<typeof SEED_HOME_FLIGHTS_JOB> {
  return async (_job: Job<typeof SEED_HOME_FLIGHTS_JOB>) => {
    const outcome = await runSeedHomeFlights(deps);
    log.info(
      {
        calls: outcome.calls,
        stored: outcome.stored,
        skipped: outcome.skipped,
        failedBatches: outcome.failedBatches,
        stopped: outcome.stopped,
      },
      'home flight seed finished',
    );
  };
}

export interface SeedHomeScheduler {
  tick(): Promise<boolean>;
  stop(): void;
}

/** One run at start, then every `everyHours`. The window is the dedupe key. */
export function startSeedHomeScheduler(
  queue: Pick<QueueDriver, 'enqueue'>,
  options: { everyHours: number; now?: () => number },
): SeedHomeScheduler {
  const now = options.now ?? Date.now;
  const intervalMs = options.everyHours * 3_600_000;

  const tick = async (): Promise<boolean> => {
    const round = String(Math.floor(now() / intervalMs));
    try {
      await queue.enqueue(
        SEED_HOME_FLIGHTS_JOB,
        { round },
        { attempts: 1, dedupeKey: `${SEED_HOME_FLIGHTS_JOB}:${round}` },
      );
      return true;
    } catch (error) {
      log.error({ err: error }, 'could not enqueue the home flight seed');
      return false;
    }
  };

  void tick();
  const interval = setInterval(() => void tick(), intervalMs);
  interval.unref?.();
  log.info({ everyHours: options.everyHours }, 'home flight seed scheduled');

  return { tick, stop: () => clearInterval(interval) };
}
