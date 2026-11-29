import { isKnownAirport } from './destination-names';
import {
  KIWI_ANSWER_ATTEMPTS,
  type ParsedSearch,
  type UnusableAnswer,
} from '@/providers/flights/kiwi-mcp';
import { addDays, daysBetween } from '@/core/dates';
import { EXPLICIT_SEARCH_MAX_AGE_MS } from '@/core/freshness';
import { MAX_CONNECTIONS, withinStops } from '@/core/best-options';
import type { PairRef, PricedCandidate } from '@/core/best-options';
import { connectionCount } from '@/core/trip/legs';
import type { FlightOffer, IsoDate } from '@/core/trip/types';
import type { CacheStore } from '@/cache';
import type { KiwiOffersRepository } from '@/db/repository';
import { AppError } from '@/lib/errors';
import type { Limiter } from '@/lib/concurrency';
import { err, ok } from '@/lib/result';
import { getLogger } from '@/lib/logger';
import { mapReturnItinerary, parseSearchFlight, toKiwiDate } from '@/providers/flights/kiwi-mcp';
import {
  KIWI_OFFERS_SCHEMA_VERSION,
  KiwiReadPath,
  type KiwiLookupResult,
} from '@/providers/flights/kiwi-read-path';
import { isHomeRoute } from '@/core/home-airports';
import type { McpClient } from '@/providers/mcp/client';
import type {
  FlightProvider,
  FlightSearchQuery,
  ProviderPage,
  ProviderRequestOptions,
  ProviderResult,
} from '@/providers/types';

/**
 * The data behind the "Best options" list: one Kiwi call per origin.
 *
 * Kiwi takes a comma list of destinations with `one_for_city: true` and answers with the cheapest
 * return per destination city. A comma list of ORIGINS would mix airports inside one trip (out of
 * Budapest, home to Vienna), so each origin is its own call and a pair is read from the offer itself.
 *
 * Every call goes through the existing 12-hour read path: stored first, then one live call. Storage is
 * keyed by origin, the date window and the destination list, so the same page view twice is a read.
 * A page view may make at most `maxLiveCalls` live calls; the rest are served from storage and the
 * pairs with nothing stored are said to be waiting, never dropped.
 *
 * Nothing here computes a price. A candidate carries the offer's own integer amount.
 */

const log = getLogger('search.best-options');

/** Live calls one page view may make. */
export const BEST_OPTIONS_MAX_LIVE_CALLS = 6;
/** How long a page waits for the live answers before it shows what storage has. */
export const BEST_OPTIONS_BUDGET_MS = 1500;

export interface BestOptionsRequest {
  readonly origins: readonly string[];
  readonly destinations: readonly string[];
  readonly earliestDeparture: IsoDate;
  readonly latestReturn: IsoDate;
  readonly minNights: number;
  readonly maxNights: number;
  readonly passengers: number;
  readonly currency: string;
}

export interface BestOptionsDeps {
  readonly client: McpClient;
  readonly cache: CacheStore;
  readonly repository: KiwiOffersRepository;
  /** One for the provider, shared by every page view. */
  readonly limiter: Limiter;
  readonly maxLiveCalls?: number;
  readonly budgetMs?: number;
  readonly now?: () => number;
  /** Read storage only: no live call is made and none is waited for. */
  readonly storedOnly?: boolean;
}

export interface BestOptionsCoverage {
  readonly combinations: number;
  /** Combinations with a stored or fresh price. */
  readonly priced: number;
  readonly waiting: number;
  readonly liveCalls: number;
  /** Origins answered from storage (fresh or older). */
  readonly fromStorage: number;
  /** The page-view cap stopped at least one origin from being checked live. */
  readonly capped: boolean;
  /** Origins still being asked when the page went out; their answer lands in storage. */
  readonly stillRunning: number;
  /** Words for the oldest stored answer shown because its live check did not finish, else null. */
  readonly fallbackNote: string | null;
}

export interface BestOptionsLoad {
  readonly candidates: readonly PricedCandidate[];
  readonly pairs: readonly PairRef[];
  readonly coverage: BestOptionsCoverage;
  readonly summary: string;
  /** Origins whose live check had not answered, so their unpriced rows are "checking". */
  readonly checkingOrigins?: readonly string[];
  /** Epoch milliseconds the list was read at, for the "checked N h ago" words. */
  readonly now: number;
}

/** The part of the storage key that says which places and nights the stored offers are for. */
export function destinationKey(
  destinations: readonly string[],
  minNights: number,
  maxNights: number,
): string {
  const codes = [...new Set(destinations.map((code) => code.toUpperCase()))].sort();
  return `${codes.join(',')}@${minNights}-${maxNights}`;
}

function readDestinationKey(key: string): { codes: string[]; min: number; max: number } {
  const [list = '', nights = ''] = key.split('@');
  const [min = '', max = ''] = nights.split('-');
  return { codes: list.split(',').filter(Boolean), min: Number(min), max: Number(max) };
}

class PageCap {
  used = 0;
  refused = 0;
  constructor(readonly max: number) {}
  tryTake(): boolean {
    if (this.used >= this.max) {
      this.refused += 1;
      return false;
    }
    this.used += 1;
    return true;
  }
}

/**
 * The flight provider the read path calls on a miss: one `search-flight` call, one origin, a
 * comma list of destinations, `one_for_city`, a departure range and a nights range.
 */
class OneForCityProvider implements FlightProvider {
  readonly metadata = {
    id: 'kiwi-mcp',
    kind: 'flights',
    displayName: 'Kiwi.com',
    isMock: false,
    mode: 'live',
    rateLimitPerMinute: 60,
    typicalLatencyMs: null,
  } as const;

  constructor(
    private readonly client: McpClient,
    private readonly cap: PageCap,
    private readonly limiter: Limiter,
  ) {}

  async checkHealth() {
    return {
      status: 'healthy' as const,
      checkedAt: new Date().toISOString(),
      latencyMs: null,
      message: 'No probe call made.',
    };
  }

  async close(): Promise<void> {}

  async searchFlights(
    query: FlightSearchQuery,
    options?: ProviderRequestOptions,
  ): Promise<ProviderResult<ProviderPage<FlightOffer>>> {
    const origin = query.origins[0];
    const key = query.destinations[0];
    if (!origin || !key) {
      return err(new AppError('VALIDATION_ERROR', 'A best-options call needs an origin.'));
    }
    if (options?.signal?.aborted) {
      return err(new AppError('PROVIDER_TIMEOUT', 'The flight search was cancelled.'));
    }
    if (!this.cap.tryTake()) {
      return err(
        new AppError('RATE_LIMITED', 'This page view has used its live price checks.', {
          context: { pageCap: this.cap.max },
        }),
      );
    }

    const { codes, min, max } = readDestinationKey(key);
    // The last day a trip of the shortest length can still leave and be home by the latest return.
    const lastDeparture = addDays(query.returnDate, -min);
    const departureTo = lastDeparture < query.departureDate ? query.departureDate : lastDeparture;

    const args = {
      flyFrom: origin,
      flyTo: codes.join(','),
      departureDate: toKiwiDate(query.departureDate),
      departureDateTo: toKiwiDate(departureTo),
      nights_in_dst_from: min,
      nights_in_dst_to: max,
      one_for_city: true,
      max_sector_stopovers: MAX_CONNECTIONS,
      adults: query.passengers,
      currency: query.currency.toUpperCase(),
      sort: 'price',
    };
    // Kiwi answers "something went wrong" with nothing in it on about half its asks: ask again,
    // as the adapter does, up to KIWI_ANSWER_ATTEMPTS.
    let parsed: ParsedSearch<FlightOffer> | UnusableAnswer | null = null;
    for (let attempt = 1; attempt <= KIWI_ANSWER_ATTEMPTS; attempt += 1) {
      const called = await this.limiter.run(() => this.client.callTool('search-flight', args));
      if (!called.ok) return err(called.error);
      parsed = parseSearchFlight<FlightOffer>(
        called.value.text,
        new Date().toISOString(),
        mapReturnItinerary,
      );
      if (!('failed' in parsed) || parsed.failed !== 'server_error') break;
    }
    if (!parsed || 'failed' in parsed) {
      return err(new AppError('PROVIDER_ERROR', 'Kiwi returned an unrecognised response.'));
    }
    return ok({ items: parsed.items, nextCursor: null });
  }
}

/** A provider that always refuses: a read path built on it can only read what is stored. */
const STORAGE_ONLY: FlightProvider = {
  metadata: {
    id: 'storage-only',
    kind: 'flights',
    displayName: 'Stored prices',
    isMock: false,
    mode: 'live',
    rateLimitPerMinute: 60,
    typicalLatencyMs: null,
  },
  async checkHealth() {
    return { status: 'healthy', checkedAt: '', latencyMs: null, message: 'Storage only.' };
  },
  async searchFlights() {
    return err(new AppError('PROVIDER_UNAVAILABLE', 'Only stored prices are read here.'));
  },
};

/** `HH:MM` out of a local date-time, read as a string; null when there is none. */
function clockOf(value: string | null | undefined): string | null {
  const match = value ? /T(\d{2}:\d{2})/.exec(value) : null;
  return match ? match[1]! : null;
}

/** One offer as a candidate, read from the offer itself: which airports it really flies. */
export function candidateFromOffer(offer: FlightOffer, passengers: number): PricedCandidate | null {
  const out = offer.outbound.segments;
  const back = offer.inbound.segments;
  const first = out[0];
  const last = out[out.length - 1];
  const returning = back[0];
  if (!first || !last || !returning) return null;

  const departureDate = first.departsAt.slice(0, 10);
  const returnDate = returning.departsAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(departureDate) || !/^\d{4}-\d{2}-\d{2}$/.test(returnDate)) {
    return null;
  }
  const lastBack = back[back.length - 1];
  const carriers = [
    ...new Set([first.carrier, returning.carrier].map((c) => c?.trim()).filter(Boolean)),
  ] as string[];
  return {
    origin: first.origin,
    destination: last.destination,
    carrier: carriers.length > 0 ? carriers.join(' / ') : null,
    outboundDeparts: clockOf(first.departsAt),
    outboundArrives: clockOf(last.arrivesAt),
    returnDeparts: clockOf(returning.departsAt),
    returnArrives: clockOf(lastBack?.arrivesAt),
    returnFrom: returning.origin || null,
    departureDate,
    returnDate,
    nights: Math.max(0, daysBetween(departureDate, returnDate)),
    stops: Math.max(connectionCount(offer.outbound), connectionCount(offer.inbound)),
    total: offer.price,
    travellers: passengers,
    // Kiwi prices the flights only.
    transferIncluded: false,
    observedAt: offer.observedAt,
    providerId: offer.providerId,
  };
}

/**
 * A live answer is stored under the group key (origin, "AYT,MLA@1-30"), which only the same
 * page can find again. Each offer is also stored under its own real pair and dates, so a list of
 * countries or a "popular" card can read it without knowing which group asked. Home routes only,
 * like every other write to this store; a failed write never fails the page.
 */
export async function storeRealPairs(
  repository: KiwiOffersRepository,
  offers: readonly FlightOffer[],
  passengers: number,
  observedAt: string,
): Promise<number> {
  let stored = 0;
  for (const offer of offers) {
    const candidate = candidateFromOffer(offer, passengers);
    if (!candidate || !isHomeRoute(candidate.origin, candidate.destination)) continue;
    try {
      await repository.put({
        origin: candidate.origin,
        destination: candidate.destination,
        departureDate: candidate.departureDate,
        returnDate: candidate.returnDate,
        adults: passengers,
        currency: offer.price.currency.toUpperCase(),
        schemaVersion: KIWI_OFFERS_SCHEMA_VERSION,
        offers: [offer],
        observedAt,
      });
      stored += 1;
    } catch (error) {
      log.warn({ err: error }, 'best options pair write failed; the answer is still shown');
    }
  }
  return stored;
}

export function describeCoverage(c: BestOptionsCoverage): string {
  const parts = [
    `${c.priced} of ${c.combinations} combination${c.combinations === 1 ? '' : 's'} checked, ${c.waiting} waiting for a price check.`,
  ];
  if (c.liveCalls > 0 || c.fromStorage > 0) {
    parts.push(
      `${c.liveCalls} live check${c.liveCalls === 1 ? '' : 's'} made, ${c.fromStorage} read from storage.`,
    );
  }
  if (c.capped) parts.push('Live checks are limited per visit; open the page again to continue.');
  if (c.stillRunning > 0) {
    parts.push(
      `${c.stillRunning} place${c.stillRunning === 1 ? ' is' : 's are'} still being checked; reload in a moment.`,
    );
  }
  if (c.fallbackNote) parts.push(`Some prices: ${c.fallbackNote}.`);
  return parts.join(' ');
}

export async function loadBestOptions(
  request: BestOptionsRequest,
  deps: BestOptionsDeps,
): Promise<BestOptionsLoad> {
  // A code the catalogue does not know never reaches Kiwi: it would spend a live call on nothing.
  const known = (code: string) => isKnownAirport(code);
  const origins = [...new Set(request.origins.map((code) => code.toUpperCase()))].filter(known);
  const destinations = [...new Set(request.destinations.map((code) => code.toUpperCase()))].filter(
    known,
  );
  const pairs: PairRef[] = origins.flatMap((origin) =>
    destinations.map((destination) => ({ origin, destination })),
  );
  const wanted = new Set(pairs.map((pair) => `${pair.origin}-${pair.destination}`));

  const cap = new PageCap(deps.maxLiveCalls ?? BEST_OPTIONS_MAX_LIVE_CALLS);
  const now = deps.now ? { now: deps.now } : {};
  const live = new KiwiReadPath({
    provider: new OneForCityProvider(deps.client, cap, deps.limiter),
    cache: deps.cache,
    repository: deps.repository,
    ...now,
  });
  const key = destinationKey(destinations, request.minNights, request.maxNights);
  const lookupFor = (origin: string) => ({
    origin,
    destination: key,
    departureDate: request.earliestDeparture,
    returnDate: request.latestReturn,
    adults: request.passengers,
    currency: request.currency,
  });

  const answers = new Map<string, KiwiLookupResult>();
  // The stored read starts now, beside the live one, so the stored rows are already in hand when the
  // budget runs out: they never wait for a live check, and a slow live check never delays them.
  const storedPath = new KiwiReadPath({
    provider: STORAGE_ONLY,
    cache: deps.cache,
    repository: deps.repository,
    ...now,
  });
  const storedReads = new Map<string, Promise<KiwiLookupResult | null>>(
    origins.map((origin) => [
      origin,
      storedPath
        .lookup(lookupFor(origin), { maxAgeMs: EXPLICIT_SEARCH_MAX_AGE_MS })
        .catch(() => null),
    ]),
  );
  const running = (deps.storedOnly ? [] : origins).map((origin) =>
    live.lookup(lookupFor(origin), { maxAgeMs: EXPLICIT_SEARCH_MAX_AGE_MS }).then(
      async (result) => {
        // Only a fresh live answer is worth a row per pair; a stored one is already stored.
        if (result.status !== 'no_data' && result.source === 'mcp') {
          await storeRealPairs(
            deps.repository,
            result.offers,
            request.passengers,
            result.observedAt,
          );
        }
        answers.set(origin, result);
      },
      (error: unknown) => log.warn({ err: error }, 'best options lookup failed'),
    ),
  );

  // Past the budget the page goes out with what has answered. The rest keeps running and lands in storage.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, deps.budgetMs ?? BEST_OPTIONS_BUDGET_MS);
  });
  await Promise.race([Promise.all(running), budget]);
  clearTimeout(timer);

  const unfinished = origins.filter((origin) => !answers.has(origin));
  if (unfinished.length > 0) {
    await Promise.all(
      unfinished.map(async (origin) => {
        // An older stored answer still shows, with its age; nothing stored stays "waiting".
        const result = await storedReads.get(origin)!;
        // Stored offers, shown with their age and never as current: the live check did not finish.
        if (result && result.status !== 'no_data') {
          answers.set(origin, { ...result, liveCheckFailed: result.status === 'stale' });
        }
      }),
    );
  }

  const candidates: PricedCandidate[] = [];
  let fromStorage = 0;
  let fallbackNote: string | null = null;
  let oldest = -1;
  for (const result of answers.values()) {
    if (result.status === 'no_data') continue;
    if (result.liveCheckFailed && result.ageMs > oldest) {
      oldest = result.ageMs;
      fallbackNote = result.fallbackLabel;
    }
    if (result.source !== 'mcp') fromStorage += 1;
    for (const offer of result.offers) {
      const candidate = candidateFromOffer(offer, request.passengers);
      if (!candidate) continue;
      if (!withinStops(candidate.stops)) continue;
      if (!wanted.has(`${candidate.origin}-${candidate.destination}`)) continue;
      if (candidate.returnDate > request.latestReturn) continue;
      candidates.push(candidate);
    }
  }

  const priced = new Set(candidates.map((c) => `${c.origin}-${c.destination}`)).size;
  const coverage: BestOptionsCoverage = {
    combinations: pairs.length,
    priced,
    waiting: pairs.length - priced,
    liveCalls: cap.used,
    fromStorage,
    capped: cap.refused > 0,
    stillRunning: deps.storedOnly ? 0 : unfinished.length,
    fallbackNote,
  };
  return {
    candidates,
    pairs,
    coverage,
    summary: describeCoverage(coverage),
    checkingOrigins: unfinished.filter((origin) => !answers.has(origin)),
    now: (deps.now ?? Date.now)(),
  };
}
