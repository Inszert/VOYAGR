import type {
  AirportCode,
  FlightOffer,
  HotelOffer,
  TransferOffer,
  TripCandidate,
  WeatherOutlook,
} from '@/core/trip/types';
import { summariseDestinations } from './destinations';
import { AppError, isAppError } from '@/lib/errors';
import { err, ok } from '@/lib/result';
import { createLimiterPool, type LimiterPool } from '@/lib/concurrency';
import { sharedVendorLimiters } from '@/providers/limiters';
import { callsWithin, concurrencyFor } from '@/providers/rate';
import { resolvePolicy } from '@/providers/policy';
import { convert, fixedRates, type ConversionFailure, type RateSource } from '@/core/fx';
import { getRateSource } from '@/providers/fx';
import type { CurrencyCode } from '@/core/money';
import { DEFAULT_FRESHNESS, freshnessOf, weakestFreshness } from '@/core/freshness';
import type { ZodType } from 'zod';
import {
  flightOfferSchema,
  hotelOfferSchema,
  transferOfferSchema,
  validateOffers,
} from '@/providers/schema';
import { getLogger } from '@/lib/logger';
import { getProviderRegistry } from '@/providers/registry';
import type {
  FlightProvider,
  HotelProvider,
  ProviderKind,
  ProviderMetadata,
  ProviderPage,
  ProviderRequestOptions,
  ProviderResult,
  TransferProvider,
  WeatherProvider,
} from '@/providers/types';
import { collectPages } from '@/providers/paging';
import { assembleRouteCandidates, flightMatchesWindow, interleave } from './assemble';
import {
  calendarFlightsFromOffers,
  otherStayLengthsFromOffers,
  windowsFromOffers,
} from './derive-windows';
import { evaluateTrip } from './evaluate';
import { weightedRankScore, type PartWeights } from '@/core/trip/scoring';
import {
  combineProvenance,
  provenanceForMode,
  type ProviderMode,
  type SourceAttribution,
} from '@/core/trip/provenance';
import { buildSearchPlan, enumerateDateWindows } from './plan';
import type {
  CalendarFlight,
  DateWindow,
  ProviderIssue,
  RankedTrip,
  RouteOffers,
  SearchDiagnostics,
  SearchOutcome,
  SearchPlan,
  SearchRequest,
} from './types';
import { getCacheStore, type CacheStore } from '@/cache';
import { pairOneWayFares, withPairs } from '@/core/trip/one-way-pair';
import { loadOneWayMonth } from './one-way';
import {
  interestShares,
  NO_INTEREST_SHARES,
  type InterestShares,
} from '@/core/trip/interest-share';
import { cachedCountsByKind } from '@/discovery/things-to-do';
import { resolveDestinationGeo } from './destination-names';
import type { PlacesProvider } from '@/providers/types';

/**
 * Search orchestration (implementation plan 1.1).
 *
 * Fans out across destinations and date windows, assembles whole trips from
 * whatever came back, then hands every candidate to the deterministic core to
 * be costed, checked and scored.
 *
 * Two rules shape this module:
 *
 *  - **A provider failure degrades a search, it never aborts one.** Every call
 *    is isolated. A flight provider that fails for one date window costs that
 *    window its trips; the other windows still return results, and the failure
 *    is reported in the diagnostics rather than swallowed.
 *  - **No number is produced here.** Totals come from `cost.ts`, eligibility
 *    from `constraints.ts`, ranking from `scoring.ts`. This module only decides
 *    which candidates exist and in what order they are presented.
 */

const log = getLogger('search.orchestrator');

/** The shortest and longest stay the calendar will show a flight price for. */
const CALENDAR_MIN_NIGHTS = 2;
const CALENDAR_MAX_NIGHTS = 14;

/** How many other stay lengths an empty result offers instead. */
const OTHER_STAYS_SHOWN = 4;

/**
 * Stands in when a page call failed.
 *
 * `callProvider` has already recorded the real failure as a reported issue, so
 * this exists only to stop `collectPages` walking further. It is never shown
 * to anyone.
 */
const PAGE_FAILED = new AppError('PROVIDER_ERROR', 'Provider page failed; already reported');

export interface SearchDependencies {
  readonly flights: FlightProvider;
  readonly hotels: HotelProvider;
  readonly weather: WeatherProvider;
  readonly transfers: TransferProvider;
  /** Injectable so a test can assert on a duration without a real clock. */
  readonly now?: () => number;
  /**
   * Set by an explicit page search (12 hours): a stored flight offer older than this triggers one
   * live lookup for the same dates. Unset for background work, which keeps the 12-hour window.
   */
  readonly storedMaxAgeMs?: number;
  /**
   * Where exchange rates come from, when a provider quotes in another
   * currency.
   *
   * Defaults to `FX_PROVIDER`'s configured source (`src/providers/fx/`) -
   * the European Central Bank's daily reference rates when `FX_PROVIDER=ecb`
   * (the default; see `docs/provider-policy.md`), or the honest empty table
   * when it is `mock`. Either way, no rate is ever invented: with no rate
   * for a pair, a foreign quote is dropped and says exactly why.
   */
  readonly rates?: RateSource;
  /**
   * Told about every provider call once it ends: who, what kind, how it
   * ended and how long it took. For per-provider observability - the page
   * wires it to `provider_requests`. Called synchronously and never awaited;
   * an observer that throws is logged and ignored, because watching a search
   * must never be able to break one.
   */
  readonly observe?: (call: ProviderCallObservation) => void;
  /** Where one-way months are cached. Defaults to the shared store. */
  readonly oneWayStore?: CacheStore;
  /** Where things to do are read from, cache only. Defaults to the shared store. */
  readonly thingsStore?: CacheStore;
  /** Names the cache key of the things-to-do entries. Never called for data. Defaults to the registry's. */
  readonly places?: PlacesProvider;
}

/**
 * Nature and food shares for each destination, read once, from the cache only.
 *
 * Only read when the person moved one of those two sliders, so a default search
 * does no extra work. A miss, an unplaced destination or a failed read is a
 * null share: left out of that trip's ranking, never counted as zero. There is
 * no provider call here.
 */
async function readInterestShares(
  plan: SearchPlan,
  deps: SearchDependencies,
  request: SearchRequest,
): Promise<Map<AirportCode, InterestShares>> {
  const shares = new Map<AirportCode, InterestShares>();
  const weights = request.partWeights;
  if (!weights || (weights.nature === 1 && weights.food === 1)) return shares;

  await Promise.all(
    plan.destinations.map(async (destination) => {
      const geo = resolveDestinationGeo(destination);
      if (!geo) {
        shares.set(destination, NO_INTEREST_SHARES);
        return;
      }

      try {
        const counts = await cachedCountsByKind({
          destination,
          destinationName: geo.name,
          position: geo.position,
          ...(deps.places ? { provider: deps.places } : {}),
          ...(deps.thingsStore ? { store: deps.thingsStore } : {}),
        });
        shares.set(destination, interestShares(counts));
      } catch (error) {
        log.warn({ destination, err: error }, 'things to do shares unavailable; left out');
        shares.set(destination, NO_INTEREST_SHARES);
      }
    }),
  );

  return shares;
}

/**
 * At most this many places get one-way fares asked for. Two calls per month
 * pair per place (out and back), so a named search of one to three places
 * pays a handful of calls and an "anywhere" search of forty pays none.
 */
export const ONE_WAY_MAX_DESTINATIONS = 3;

/**
 * Trips of two one-way tickets, for the months the windows touch.
 *
 * The vendor's round-trip cache is sparse and its one-way cache dense (VIE-KZN,
 * November 2026: 2 round-trip rows against single flights on 13 outbound and
 * 8 return days). Every call goes through `callProvider`, so it takes its
 * limiter slot and counts against `maxProviderCalls`; each month and
 * direction is cached on its own (`loadOneWayMonth`).
 */
async function fetchOneWayPairs(
  plan: SearchPlan,
  deps: SearchDependencies,
  request: SearchRequest,
  windows: readonly DateWindow[],
  issues: ProviderIssue[],
  budget: CallBudget,
): Promise<FlightOffer[]> {
  if (!deps.flights.searchOneWay || plan.destinations.length > ONE_WAY_MAX_DESTINATIONS) return [];

  const outMonths = [...new Set(windows.map((window) => window.departureDate.slice(0, 7)))];
  const backMonths = [...new Set(windows.map((window) => window.returnDate.slice(0, 7)))];
  const store = deps.oneWayStore ?? getCacheStore();
  const { profile } = request;

  const load = (origin: AirportCode, destination: AirportCode, month: string) =>
    loadOneWayMonth(
      { origin, destination, month, currency: plan.currency, passengers: plan.passengers },
      {
        flights: deps.flights,
        store,
        ...(deps.now ? { now: deps.now } : {}),
        call: (run) =>
          callProvider(
            {
              kind: 'flights' as const,
              providerId: deps.flights.metadata.id,
              ...pacing(deps.flights.metadata),
              scope: `flights:one-way:${origin}-${destination}:${month}`,
            },
            issues,
            budget,
            run,
          ),
      },
    );

  const perRoute = await Promise.all(
    plan.origins.flatMap((origin) =>
      plan.destinations.map(async (destination) => {
        const [outs, backs] = await Promise.all([
          Promise.all(outMonths.map((month) => load(origin, destination, month))),
          Promise.all(backMonths.map((month) => load(destination, origin, month))),
        ]);
        return pairOneWayFares(outs.flat(), backs.flat(), {
          minNights: profile.minNights,
          maxNights: profile.maxNights,
          earliestDeparture: profile.earliestDeparture,
          latestReturn: profile.latestReturn,
        });
      }),
    ),
  );

  return perRoute.flat();
}

/** One provider call, as the search saw it end. */
export interface ProviderCallObservation {
  readonly providerId: string;
  readonly kind: string;
  readonly status: 'ok' | 'error' | 'timeout' | 'rate_limited';
  readonly durationMs: number;
  /** Items on the page it returned, or null when it returned none. */
  readonly resultCount: number | null;
}

/**
 * `knownRates` lets a caller that is about to override `rates` anyway skip
 * the fetch entirely - every test in this suite that supplies its own
 * `fixedRates(...)` table must never cause a real network call to the ECB
 * as a side effect of building defaults it is about to discard. Real
 * callers (nothing passed) still get the configured live source.
 */
async function defaultDependencies(knownRates?: RateSource): Promise<SearchDependencies> {
  const registry = getProviderRegistry();

  return {
    flights: registry.flights,
    hotels: registry.hotels,
    weather: registry.weather,
    transfers: registry.transfers,
    // See `SearchDependencies.rates` - FX_PROVIDER decides what this holds.
    rates: knownRates ?? (await getRateSource()),
  };
}

/**
 * What the search is allowed to spend, and what it has spent.
 *
 * Replaces the single limiter and the loose call tally that stood here. Two
 * things changed, both from the live-provider readiness gate:
 *
 *  - **One limiter per provider, not one per search.** A rate limit belongs
 *    to a vendor, so a slow hotel vendor no longer throttles the flight calls
 *    queued behind it, and two vendors are no longer held to a single budget
 *    sized for neither. Within a provider it is still one shared limiter for
 *    the whole search, still taken around the leaf call.
 *  - **A ceiling on calls.** The defaults imply about seventy provider calls
 *    per search, a figure chosen when a call cost nothing. Against a metered
 *    vendor an unbounded fan-out is a bill, so the search stops calling at
 *    `maxCalls` and says so in the diagnostics rather than quietly spending.
 */
interface CallBudget {
  readonly pool: LimiterPool;
  /** The most any one provider may have in flight, before its own limit applies. */
  readonly concurrency: number;
  /** The most calls this whole search may make, across every provider. */
  readonly maxCalls: number;
  /** Mutable tally of real provider calls, for the diagnostics. */
  calls: number;
  /** Set once the ceiling has been reported, so it is reported once. */
  exhausted: boolean;
  readonly now: () => number;
  readonly observe: ((call: ProviderCallObservation) => void) | undefined;
}

/** How a call ended, by the error code it ended with. */
function statusFor(code: string | null): ProviderCallObservation['status'] {
  if (code === null) return 'ok';
  if (code === 'RATE_LIMITED') return 'rate_limited';
  if (code === 'PROVIDER_TIMEOUT') return 'timeout';
  return 'error';
}

/** Tell the observer, without letting it throw into the search. */
function report(budget: CallBudget, call: ProviderCallObservation): void {
  if (!budget.observe) return;
  try {
    budget.observe(call);
  } catch (error) {
    log.warn({ err: error }, 'provider call observer threw; ignored');
  }
}

/** How many items a call returned: a page's items, or an array's length. */
function countOf(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items)) {
    return (value as { items: unknown[] }).items.length;
  }
  return null;
}

/** Everything one provider call needs in order to report itself when it fails. */
interface CallContext {
  readonly kind: ProviderKind;
  readonly providerId: string;
  readonly scope: string;
}

/** A call context, plus what the provider says it will tolerate. */
interface CallTarget extends CallContext {
  readonly rateLimitPerMinute: number | null;
  /** What a call to this vendor was measured to take; null when unmeasured. */
  readonly typicalLatencyMs: number | null;
}

/**
 * The two numbers that decide how hard a provider may be driven.
 *
 * Read off the adapter together, because they only mean anything together:
 * a quota bounds calls per minute, a measured duration says how many of
 * those can be in flight at once without breaching it.
 */
function pacing(metadata: ProviderMetadata): {
  rateLimitPerMinute: number | null;
  typicalLatencyMs: number | null;
} {
  return {
    rateLimitPerMinute: metadata.rateLimitPerMinute,
    typicalLatencyMs: metadata.typicalLatencyMs ?? null,
  };
}

/**
 * Run one provider call under the search's concurrency bound, converting every
 * failure into a recorded issue.
 *
 * Adapters are contracted to return `Result` rather than throw, but a thrown
 * error from a misbehaving adapter must degrade the search exactly as a returned
 * one does - an adapter bug is not a reason to show the user nothing.
 */
async function callProvider<T>(
  target: CallTarget,
  issues: ProviderIssue[],
  budget: CallBudget,
  run: () => Promise<ProviderResult<T>>,
): Promise<T | null> {
  const { rateLimitPerMinute, typicalLatencyMs, ...context } = target;

  /*
   * The ceiling, checked before the call rather than after it.
   *
   * Reported once and then silently obeyed: one issue says the search was
   * cut short, and forty more saying it again would bury the real failures
   * underneath. The search degrades rather than aborting, which is the same
   * stance a failed provider call gets.
   */
  if (budget.calls >= budget.maxCalls) {
    if (!budget.exhausted) {
      budget.exhausted = true;

      issues.push({
        ...context,
        code: 'PROVIDER_ERROR',
        message: 'This search reached its provider-call limit, so some options were not checked.',
      });
    }

    return null;
  }

  // Counted here, where a call actually happens, rather than at each call
  // site. Once a query can span several pages, a caller counting its own
  // calls is a caller that will drift from the truth.
  budget.calls += 1;
  const started = budget.now();
  const observed = (code: string | null, value: unknown) =>
    report(budget, {
      providerId: context.providerId,
      kind: context.kind,
      status: statusFor(code),
      durationMs: Math.max(0, budget.now() - started),
      resultCount: code === null ? countOf(value) : null,
    });

  try {
    /*
     * The only place in the search that takes a slot, and the only place that
     * decides how big that provider's slot pool is. Acquiring one around the
     * fan-out instead would deadlock: see the rule in `concurrency.ts`.
     */
    // A vendor that states a rate limit has one limiter for the whole process;
    // one that does not (every mock) keeps the search's own pool.
    const pool = rateLimitPerMinute === null ? budget.pool : sharedVendorLimiters();
    const limiter = pool.for(
      context.providerId,
      concurrencyFor(rateLimitPerMinute, budget.concurrency, typicalLatencyMs),
    );

    const result = await limiter.run(run);

    if (result.ok) {
      observed(null, result.value);
      return result.value;
    }

    observed(result.error.code, null);
    issues.push({ ...context, code: result.error.code, message: result.error.publicMessage });
  } catch (error) {
    log.warn({ ...context, err: error }, 'provider adapter threw instead of returning a result');
    observed(isAppError(error) ? error.code : 'PROVIDER_ERROR', null);

    issues.push({
      ...context,
      code: isAppError(error) ? error.code : 'PROVIDER_ERROR',
      message: isAppError(error)
        ? error.publicMessage
        : 'A travel data provider returned an unexpected response.',
    });
  }

  return null;
}

/**
 * Screen a page of offers before any of it reaches the domain.
 *
 * An adapter's TypeScript signature is a promise about our own code and says
 * nothing about the JSON a vendor actually sent. Everything a provider
 * returns is checked against `src/providers/schema.ts` here, at the one place
 * a page arrives, so nothing has to remember to do it per call site.
 *
 * A malformed offer is dropped and reported, never fatal: nineteen good
 * hotels and one recorded issue is a better search than no search, and it is
 * the same stance already taken on a failed call. The issue is recorded once
 * per page rather than once per offer, because a vendor sending one bad shape
 * usually sends forty.
 */
function screen<T>(
  schema: ZodType<T>,
  page: ProviderPage<unknown> | null,
  context: CallContext,
  issues: ProviderIssue[],
): ProviderPage<T> | null {
  if (!page) return null;

  return { ...page, items: screenList(schema, page.items, context, issues) };
}

/** The same screening, for a provider that answers with a plain list. */
function screenList<T>(
  schema: ZodType<T>,
  offers: readonly unknown[] | null,
  context: CallContext,
  issues: ProviderIssue[],
): readonly T[] {
  if (!offers) return [];

  const { accepted, rejected } = validateOffers(schema, offers);

  if (rejected.length > 0) {
    log.warn(
      { ...context, rejected: rejected.length, problems: rejected[0]?.problems },
      'provider returned offers that failed validation',
    );

    issues.push({
      ...context,
      code: 'PROVIDER_ERROR',
      message:
        rejected.length === 1
          ? 'One offer from a travel provider was malformed and was left out.'
          : `${rejected.length} offers from a travel provider were malformed and were left out.`,
    });
  }

  return accepted;
}

/**
 * The per-call options one provider gets.
 *
 * The timeout is the vendor's when the vendor declared one, and the product's
 * otherwise. `resolvePolicy` has encoded that rule since the live-provider
 * research and nothing read it, which is how a flight vendor that polls
 * airlines for twelve seconds came to be held to the eight a mock needs:
 * every live call was aborted, and an aborted search looks exactly like a
 * market with no flights in it.
 */
function requestOptions(
  plan: SearchPlan,
  requestId: string | undefined,
  metadata?: ProviderMetadata,
): ProviderRequestOptions {
  const timeoutMs = metadata?.operationOverrides?.search
    ? resolvePolicy('search', metadata).timeoutMs
    : plan.limits.providerTimeoutMs;

  return {
    ...(requestId ? { requestId } : {}),
    timeoutMs,
    // A live adapter that honours the signal stops work the moment the budget
    // is spent. A mock ignores it, which is why `timeoutMs` is sent as well.
    signal: AbortSignal.timeout(timeoutMs),
  };
}

function destinationNameFor(request: SearchRequest, destination: AirportCode): string {
  return request.destinationNames?.[destination] ?? destination;
}

/** Per-destination context fetched once and reused across every date window. */
interface DestinationContext {
  readonly outlook: readonly WeatherOutlook[];
  readonly transfers: readonly TransferOffer[];
}

/**
 * Fetch weather and transfers once per destination rather than once per trip.
 *
 * Both answer a question about the destination, not about a particular
 * departure date, so fetching them per date window would multiply the call
 * count by the number of windows for no new information.
 */
async function fetchDestinationContexts(
  plan: SearchPlan,
  deps: SearchDependencies,
  request: SearchRequest,
  issues: ProviderIssue[],
  budget: CallBudget,
): Promise<Map<AirportCode, DestinationContext>> {
  const options = requestOptions(plan, request.requestId);

  const entries = await Promise.all(
    plan.destinations.map(async (destination) => {
      const [outlook, transfers] = await Promise.all([
        callProvider(
          {
            kind: 'weather',
            providerId: deps.weather.metadata.id,
            ...pacing(deps.weather.metadata),
            scope: `weather:${destination}`,
          },
          issues,
          budget,
          () =>
            deps.weather.getOutlook(
              { destination, startDate: plan.earliestDate, endDate: plan.latestDate },
              options,
            ),
        ),
        callProvider(
          {
            kind: 'transfers',
            providerId: deps.transfers.metadata.id,
            ...pacing(deps.transfers.metadata),
            scope: `transfers:${destination}`,
          },
          issues,
          budget,
          () =>
            deps.transfers.searchTransfers(
              {
                airport: destination,
                destinationName: destinationNameFor(request, destination),
                passengers: plan.passengers,
                currency: plan.currency,
              },
              options,
            ),
        ),
      ]);

      // A missing outlook or transfer degrades a trip rather than removing it:
      // the scoring engine treats an empty forecast as neutral, and the cost
      // engine reports an unpriced transfer as an excluded line plus a warning.
      return [
        destination,
        {
          outlook: outlook ?? [],
          // Screened like every other provider response. A transfer arrives
          // as a plain list rather than a page, which is the only difference.
          transfers: screenList(
            transferOfferSchema,
            transfers,
            {
              kind: 'transfers',
              providerId: deps.transfers.metadata.id,
              scope: `transfers:${destination}`,
            },
            issues,
          ),
        },
      ] as const;
    }),
  );

  return new Map(entries);
}

/** Flights for one date window, across every origin and destination at once. */
async function fetchFlightsForWindow(
  plan: SearchPlan,
  deps: SearchDependencies,
  request: SearchRequest,
  window: DateWindow,
  issues: ProviderIssue[],
  budget: CallBudget,
): Promise<readonly FlightOffer[]> {
  // Enough headroom for every route to be represented, rather than for one
  // cheap destination to fill the whole response.
  const wanted =
    plan.origins.length * plan.destinations.length * plan.limits.maxFlightOffersPerRoute;

  const context = {
    kind: 'flights' as const,
    providerId: deps.flights.metadata.id,
    ...pacing(deps.flights.metadata),
    scope: `flights:${window.departureDate}..${window.returnDate}`,
  };

  /*
   * One call per route for a vendor that prices a single route at a time.
   *
   * Aviasales answers one origin and one destination per request. Handing it
   * all sixteen destinations in one query meant it searched the first and
   * silently ignored the other fifteen, so a globe priced by it showed a
   * single country. Each route is its own call here, and each one still goes
   * through the shared per-provider limiter inside `callProvider`: the fan-out
   * is wrapped around leaf calls, never the other way round.
   */
  const perRoute = deps.flights.metadata.answersByMonth === true;
  /*
   * Per origin, with every destination in the one question. The adapter turns
   * a many-destination question into a single "cheapest to everywhere" call,
   * and a one-destination question into an exact route query, so the fan-out
   * here is by departure airport only.
   */
  const routes = perRoute
    ? plan.origins.map((origin) => ({ origins: [origin], destinations: plan.destinations }))
    : [{ origins: plan.origins, destinations: plan.destinations }];

  const perRouteResults = await Promise.all(
    routes.map(async (route) => {
      // Paged, because "one call returns everything" is false for every vendor
      // evaluated. Each page is a separate provider call and takes its own slot.
      const { result, error } = await collectPages<FlightOffer>(
        async (cursor) => {
          const page = await callProvider(context, issues, budget, () =>
            deps.flights.searchFlights(
              {
                origins: route.origins,
                destinations: route.destinations,
                departureDate: window.departureDate,
                returnDate: window.returnDate,
                passengers: plan.passengers,
                currency: plan.currency,
                directOnly: request.profile.requireDirectFlights,
                ...(deps.storedMaxAgeMs === undefined
                  ? {}
                  : { maxStoredAgeMs: deps.storedMaxAgeMs }),
                maxResults: perRoute
                  ? 1000
                  : plan.limits.maxFlightOffersPerRoute * plan.destinations.length,
                ...(cursor ? { cursor } : {}),
              },
              requestOptions(plan, request.requestId, deps.flights.metadata),
            ),
          );

          const screened = screen(flightOfferSchema, page, context, issues);

          return screened ? ok(screened) : err(PAGE_FAILED);
        },
        {
          maxItems: perRoute ? 1000 : wanted,
          maxPages: plan.limits.maxPagesPerSearch,
        },
      );

      // `callProvider` already recorded the failure; nothing more to report here.
      void error;

      return result.items;
    }),
  );

  return perRouteResults.flat();
}

async function fetchHotels(
  plan: SearchPlan,
  deps: SearchDependencies,
  request: SearchRequest,
  destination: AirportCode,
  window: DateWindow,
  issues: ProviderIssue[],
  budget: CallBudget,
): Promise<readonly HotelOffer[]> {
  const { profile } = request;

  const context = {
    kind: 'hotels' as const,
    providerId: deps.hotels.metadata.id,
    ...pacing(deps.hotels.metadata),
    scope: `hotels:${destination}:${window.departureDate}..${window.returnDate}`,
  };

  const { result } = await collectPages<HotelOffer>(
    async (cursor) => {
      const page = await callProvider(context, issues, budget, () =>
        deps.hotels.searchHotels(
          {
            ...(cursor ? { cursor } : {}),
            destination,
            checkIn: window.departureDate,
            checkOut: window.returnDate,
            guests: plan.passengers,
            currency: plan.currency,
            // Hard requirements are pushed into the query rather than filtered
            // afterwards, so the provider does not spend its response budget on
            // rooms that could never be eligible.
            ...(profile.minHotelReviewScore !== null
              ? { minReviewScore: profile.minHotelReviewScore }
              : {}),
            ...(profile.requireFreeCancellation ? { freeCancellationOnly: true } : {}),
            // Headroom above the keep-limit, because the provider applies
            // those filters to this budget before we see anything.
            maxResults: plan.limits.maxHotelOffersPerDestination * 3,
          },
          requestOptions(plan, request.requestId, deps.hotels.metadata),
        ),
      );

      const screened = screen(hotelOfferSchema, page, context, issues);

      return screened ? ok(screened) : err(PAGE_FAILED);
    },
    {
      maxItems: plan.limits.maxHotelOffersPerDestination * 3,
      maxPages: plan.limits.maxPagesPerSearch,
    },
  );

  return result.items;
}

/**
 * Cost, check and score one candidate.
 *
 * Returns null when the candidate cannot be costed honestly. A provider that
 * quotes in a currency the search did not ask for is a contract violation, and
 * converting it here with an invented rate would put a wrong number in front of
 * a user.
 */
type ConvertedCandidate =
  | { readonly ok: true; readonly candidate: TripCandidate }
  | {
      readonly ok: false;
      readonly kind: ProviderKind;
      readonly providerId: string;
      readonly message: string;
    };

/**
 * Put every price on a candidate into one currency.
 *
 * Both quotes and the hotel's excluded fees, because a total assembled from
 * two currencies is not a total. Same currency in and out costs nothing: the
 * common case does no work and allocates no new objects.
 *
 * What a user is told is deliberately plain. "No exchange rate" is a fact
 * about us, not about the trip, and saying so is better than implying the
 * provider was at fault - or worse, saying nothing and showing a shorter list.
 */
function convertCandidate(
  candidate: TripCandidate,
  currency: CurrencyCode,
  rates: RateSource,
): ConvertedCandidate {
  const flightConversion = convert(candidate.flight.price, currency, rates);

  if (!flightConversion.ok) {
    return {
      ok: false,
      kind: 'flights',
      providerId: candidate.flight.providerId,
      message: explainConversion(flightConversion.failure, 'flight'),
    };
  }

  const { hotel } = candidate;

  // No priced stay: only the flight has a price to convert.
  if (hotel === null) {
    return flightConversion.value === candidate.flight.price
      ? { ok: true, candidate }
      : {
          ok: true,
          candidate: {
            ...candidate,
            flight: { ...candidate.flight, price: flightConversion.value },
          },
        };
  }

  const hotelConversion = convert(hotel.totalPrice, currency, rates);

  if (!hotelConversion.ok) {
    return {
      ok: false,
      kind: 'hotels',
      providerId: hotel.providerId,
      message: explainConversion(hotelConversion.failure, 'hotel'),
    };
  }

  /*
   * The excluded fees travel with the price they belong to.
   *
   * A fee left in the vendor's currency beside a converted total is worse
   * than no fee line at all - it is the same number in two units - so a fee
   * that cannot be converted fails the whole candidate rather than being
   * quietly dropped. Never silently drop a cost is the rule this obeys.
   */
  const fees = hotel.excludedFees;
  const feeConversion = fees === null ? null : convert(fees, currency, rates);

  if (feeConversion && !feeConversion.ok) {
    return {
      ok: false,
      kind: 'hotels',
      providerId: hotel.providerId,
      message: explainConversion(feeConversion.failure, 'hotel fee'),
    };
  }

  const unchanged =
    flightConversion.value === candidate.flight.price &&
    hotelConversion.value === hotel.totalPrice &&
    (feeConversion === null || feeConversion.value === fees);

  if (unchanged) return { ok: true, candidate };

  return {
    ok: true,
    candidate: {
      ...candidate,
      flight: { ...candidate.flight, price: flightConversion.value },
      hotel: {
        ...hotel,
        totalPrice: hotelConversion.value,
        excludedFees: feeConversion ? feeConversion.value : null,
      },
    },
  };
}

function explainConversion(failure: ConversionFailure, what: string): string {
  return failure.reason === 'no_rate'
    ? `A ${what} was quoted in ${failure.from} and no ${failure.from} to ${failure.to} exchange rate was available, so it was left out.`
    : `A ${what} was quoted in ${failure.from} and the ${failure.from} to ${failure.to} exchange rate was too old to use, so it was left out.`;
}

function rankCandidate(
  candidate: TripCandidate,
  request: SearchRequest,
  currency: string,
  issues: ProviderIssue[],
  rates: RateSource,
): RankedTrip | null {
  /*
   * A foreign quote is converted, or it is dropped - never guessed.
   *
   * Before this, a price in another currency was simply left out, and a
   * response entirely in the wrong currency became zero results and one
   * diagnostic: a wrong answer wearing an empty one's clothes. Now the search
   * asks for a rate. If there is one, the price is converted by
   * `src/core/fx.ts` with the arithmetic in integer minor units. If there is
   * not, the trip is still dropped - because the alternative is inventing a
   * number a user would be shown - but the diagnostic says which pair was
   * missing, which is something somebody can act on.
   */
  const converted = convertCandidate(candidate, currency, rates);

  if (!converted.ok) {
    issues.push({
      kind: converted.kind,
      providerId: converted.providerId,
      scope: `${converted.kind}:${candidate.destination}`,
      code: 'PROVIDER_ERROR',
      message: converted.message,
    });

    return null;
  }

  candidate = converted.candidate;

  try {
    return evaluateTrip(candidate, request.profile);
  } catch (error) {
    // A candidate the core refuses to cost is dropped rather than shown with a
    // partial total: loud in the logs, absent from the results.
    log.error({ candidateId: candidate.id, err: error }, 'candidate could not be costed');
    return null;
  }
}

/**
 * Ranking order.
 *
 * Score first, then the cheaper trip, then the id. The last tiebreak is not
 * cosmetic: without it two equally scored trips could swap places between
 * refreshes and look like a change worth alerting on.
 */
function compareRanked(weights?: PartWeights) {
  return (a: RankedTrip, b: RankedTrip): number => compareWeighted(a, b, weights);
}

function compareWeighted(a: RankedTrip, b: RankedTrip, weights?: PartWeights): number {
  return (
    weightedRankScore(b.score, weights) - weightedRankScore(a.score, weights) ||
    a.cost.total.amount - b.cost.total.amount ||
    a.candidate.id.localeCompare(b.candidate.id)
  );
}

/**
 * The distinct flights and hotels seen for each route.
 *
 * Built from every candidate that was assembled, so the swap options a user is
 * offered do not depend on how many results the page happens to show. Bounded,
 * because a wide search sees a lot and nobody compares thirty hotels.
 */
function collectRouteOffers(candidates: readonly TripCandidate[], limit: number): RouteOffers[] {
  const byRoute = new Map<
    string,
    { route: RouteOffers; flights: Map<string, FlightOffer>; hotels: Map<string, HotelOffer> }
  >();

  for (const candidate of candidates) {
    const key = `${candidate.destination}|${candidate.dates.departureDate}|${candidate.dates.nights}`;
    let entry = byRoute.get(key);

    if (!entry) {
      entry = {
        route: {
          destination: candidate.destination,
          departureDate: candidate.dates.departureDate,
          nights: candidate.dates.nights,
          flights: [],
          hotels: [],
        },
        flights: new Map(),
        hotels: new Map(),
      };
      byRoute.set(key, entry);
    }

    if (!entry.flights.has(candidate.flight.id))
      entry.flights.set(candidate.flight.id, candidate.flight);
    if (candidate.hotel && !entry.hotels.has(candidate.hotel.id))
      entry.hotels.set(candidate.hotel.id, candidate.hotel);
  }

  return [...byRoute.values()].map((entry) => ({
    ...entry.route,
    flights: [...entry.flights.values()]
      .sort((a, b) => a.price.amount - b.price.amount)
      .slice(0, limit),
    hotels: [...entry.hotels.values()]
      .sort((a, b) => a.totalPrice.amount - b.totalPrice.amount)
      .slice(0, limit),
  }));
}

/** Index the flight offers for one window by the airport they arrive at. */
function groupByArrival(offers: readonly FlightOffer[]): Map<AirportCode, FlightOffer[]> {
  const grouped = new Map<AirportCode, FlightOffer[]>();

  for (const offer of offers) {
    const destination = offer.outbound.segments.at(-1)?.destination;
    if (destination === undefined) continue;

    const existing = grouped.get(destination);
    if (existing) existing.push(offer);
    else grouped.set(destination, [offer]);
  }

  return grouped;
}

/**
 * Narrow the plan to the number of date windows the flight vendor can serve.
 *
 * Each date window is one flight call. How many of those fit inside the
 * search's time budget is not a property of the request - it is a property of
 * whoever is answering: an in-process mock serves eight instantly, and Duffel,
 * which allows thirty calls a minute and takes about four and a half seconds
 * to answer one, serves four. Planning eight against Duffel does not find more
 * trips, it just makes somebody wait twice as long for the same ones.
 *
 * The narrowing is a **plan** change, not a result filter, and that is the
 * point. `buildDateBreakdown` reports on `plan.dateWindows`, so a window that
 * was dropped here is a window it never claims to have priced. Dropping the
 * work but keeping the window would print "nothing found on those dates" for
 * dates nobody asked about.
 *
 * Sampling keeps the first and last window, so the dates that are priced still
 * span the whole travel window and `plan.earliestDate`/`latestDate` - which is
 * what the weather and transfer calls are cut to - stay true.
 */
function narrowToTimeBudget(
  plan: SearchPlan,
  flights: FlightProvider,
  request: SearchRequest,
): SearchPlan {
  const { rateLimitPerMinute, typicalLatencyMs } = flights.metadata;

  const affordable = callsWithin(
    plan.limits.searchTimeBudgetMs,
    concurrencyFor(rateLimitPerMinute, plan.limits.providerConcurrency, typicalLatencyMs ?? null),
    typicalLatencyMs ?? null,
  );

  if (affordable >= plan.dateWindows.length) return plan;

  log.info(
    {
      provider: flights.metadata.id,
      planned: plan.dateWindows.length,
      affordable,
      rateLimitPerMinute,
      typicalLatencyMs,
    },
    'date windows narrowed to what the flight provider can serve in the time budget',
  );

  return buildSearchPlan({
    ...request,
    limits: { ...request.limits, maxDateWindows: affordable },
  });
}

/**
 * Run a complete search.
 *
 * @throws AppError VALIDATION_ERROR when the request cannot describe any trip.
 *   Provider failures never throw: they are reported in
 *   `outcome.diagnostics.issues`, and the search returns what it could build.
 */
export async function runSearch(
  request: SearchRequest,
  dependencies?: Partial<SearchDependencies>,
): Promise<SearchOutcome> {
  // The plan is built before the providers are resolved, so an invalid request
  // fails on its own terms rather than on a configuration error.
  const planned = buildSearchPlan(request);

  const deps: SearchDependencies = {
    ...(await defaultDependencies(dependencies?.rates)),
    ...dependencies,
  };
  const now = deps.now ?? Date.now;
  const startedAt = now();

  // ...and then rebuilt once the flight vendor is known, because how many
  // date windows are worth planning is a fact about that vendor. Rebuilt
  // rather than edited: a plan whose `dateWindows` no longer agree with its
  // own `limits` is a plan nobody can reason about afterwards.
  const plan = narrowToTimeBudget(planned, deps.flights, request);

  const issues: ProviderIssue[] = [];
  /*
   * What this search may spend. The fan-out below is structural - it decides
   * what to ask and in what shape - while this decides how much of it reaches
   * a provider, and how much of it happens at all. Keeping those separate is
   * what stopped the nested bounds from multiplying.
   */
  const budget: CallBudget = {
    pool: createLimiterPool(plan.limits.providerConcurrency),
    concurrency: plan.limits.providerConcurrency,
    maxCalls: plan.limits.maxProviderCalls,
    calls: 0,
    exhausted: false,
    now: deps.now ?? Date.now,
    observe: deps.observe,
  };

  const contexts = await fetchDestinationContexts(plan, deps, request, issues, budget);

  // One unit of work per date window: its flights, then its hotels. Every
  // window is started at once and the limiter paces the calls, so a slow window
  // holds up nothing but itself.
  /*
   * A vendor that answers a month at a time is asked for the months once, and
   * the windows are then read off the days its flights actually fly. Asking it
   * for exact day pairs finds almost nothing, because the cache seldom holds
   * the pair. Every other vendor keeps the planned windows and is asked per
   * window, as before.
   */
  let windows = plan.dateWindows;
  let monthlyByDestination: Map<AirportCode, FlightOffer[]> | null = null;
  let calendarFlights: readonly CalendarFlight[] | undefined;
  let otherStayLengths: readonly CalendarFlight[] | undefined;
  // Everything the flight vendor returned, before any of our rules narrowed it.
  let flightOffersFound = 0;

  if (deps.flights.metadata.answersByMonth) {
    const monthsSeen = new Set<string>();
    /*
     * Every month pair the traveller's dates allow, read off all of the
     * windows rather than the evenly spread sample. The sample is a bound on
     * hotel calls; here there is one call per month pair, and a pair that
     * the sample happened to skip - the trips that leave in late November
     * and come back in December - was a whole month of fares never asked for.
     */
    const representatives = enumerateDateWindows(request.profile).filter((window) => {
      const key = `${window.departureDate.slice(0, 7)}|${window.returnDate.slice(0, 7)}`;
      if (monthsSeen.has(key)) return false;
      monthsSeen.add(key);
      return true;
    });

    const fetched = await Promise.all(
      representatives.map((window) =>
        fetchFlightsForWindow(plan, deps, request, window, issues, budget),
      ),
    );

    const byId = new Map<string, FlightOffer>();
    for (const offer of fetched.flat()) byId.set(offer.id, offer);
    const roundTrips = [...byId.values()];

    // Two one-way tickets, kept only where no return fare is as cheap.
    const monthly = withPairs(
      roundTrips,
      await fetchOneWayPairs(plan, deps, request, representatives, issues, budget),
    );

    monthlyByDestination = groupByArrival(monthly);
    // What the same answer says about the days no trip is built for.
    //
    // Wider than the nights the traveller typed: a two-night or a five-night
    // fare is often the cheaper one, and a calendar that only knows the
    // minimum length says every day costs about the same. Choosing a day
    // searches exactly those dates, and that search holds to what they asked.
    // Return fares only: a pair of single tickets is not a return fare.
    calendarFlights = calendarFlightsFromOffers(roundTrips, {
      minNights: CALENDAR_MIN_NIGHTS,
      maxNights: Math.max(request.profile.maxNights, CALENDAR_MAX_NIGHTS),
    });
    // Asked about many places, the vendor gives each one its cheapest days, so
    // every place needs its own window; asked about one, a couple of the
    // cheapest day pairs are enough.
    const many = plan.destinations.length > 1;
    windows = windowsFromOffers(
      monthly,
      request.profile,
      many ? 1 : 2,
      many ? plan.destinations.length : plan.limits.maxDateWindows,
      // Enough extra windows that the calendar has a price on most days, not
      // only on the cheapest few. Each costs a hotel call only for the places
      // that have a flight on exactly those days.
      plan.limits.calendarCoverageDays,
    );
    flightOffersFound = monthly.length;

    // Fares, but none of the length asked for: say what lengths there were,
    // rather than letting the page conclude the vendor had nothing.
    if (windows.length === 0 && monthly.length > 0) {
      otherStayLengths = otherStayLengthsFromOffers(monthly, request.profile, OTHER_STAYS_SHOWN);
    }
  }

  // Flights first, for every window, so the cheapest windows per destination are
  // known before any stay is priced.
  const windowFlights = await Promise.all(
    windows.map(async (window) => {
      const flightsByDestination =
        monthlyByDestination ??
        groupByArrival(
          await fetchFlightsForWindow(plan, deps, request, window, issues, budget).then(
            (offers) => {
              flightOffersFound += offers.length;
              return offers;
            },
          ),
        );
      return { window, flightsByDestination };
    }),
  );

  // For a month-at-a-time vendor the offers cover the whole month, so keep only
  // the flights that fly this window.
  const flightsFor = (
    entry: (typeof windowFlights)[number],
    destination: AirportCode,
  ): readonly FlightOffer[] =>
    (entry.flightsByDestination.get(destination) ?? []).filter(
      (offer) => !monthlyByDestination || flightMatchesWindow(offer, entry.window),
    );

  /*
   * Stays are priced only for each destination's cheapest few flight windows.
   * This is a choice of what to price, and ranking is untouched: a window left
   * out is still assembled, its stay reported as not priced, and the cost
   * engine keeps that line out of the total. Cheapest flight first, the earlier
   * departure on a tie, so the choice is the same on every run.
   */
  const pricedWindows = new Map<AirportCode, Set<DateWindow>>();
  for (const destination of plan.destinations) {
    const ranked = windowFlights
      .map((entry) => {
        const cheapest = flightsFor(entry, destination).reduce<number | null>(
          (low, offer) => (low === null || offer.price.amount < low ? offer.price.amount : low),
          null,
        );
        return { window: entry.window, cheapest };
      })
      .filter((entry): entry is { window: DateWindow; cheapest: number } => entry.cheapest !== null)
      .sort(
        (a, b) =>
          a.cheapest - b.cheapest ||
          a.window.departureDate.localeCompare(b.window.departureDate) ||
          a.window.returnDate.localeCompare(b.window.returnDate),
      )
      .slice(0, plan.limits.maxHotelWindowsPerDestination);
    pricedWindows.set(destination, new Set(ranked.map((entry) => entry.window)));
  }

  const perWindow = await Promise.all(
    windowFlights.map(async (entry) => {
      const { window } = entry;

      return Promise.all(
        plan.destinations.map(async (destination): Promise<TripCandidate[]> => {
          const routeFlights = flightsFor(entry, destination);
          // No flights means no trip. Skipping the hotel call here is the
          // single biggest saving in the whole fan-out.
          if (routeFlights.length === 0) return [];

          // A slot configured as absent is a stated fact, not an outage: asking
          // it would spend a call to learn what the configuration already says,
          // and report a "degraded" search on every request in production.
          // Other failures are still reported, and the trip is still assembled
          // - without a stay - because the flights were real.
          const hotels =
            deps.hotels.metadata.mode === 'absent' || !pricedWindows.get(destination)?.has(window)
              ? []
              : await fetchHotels(plan, deps, request, destination, window, issues, budget);

          const context = contexts.get(destination);

          return assembleRouteCandidates({
            destination,
            destinationName: destinationNameFor(request, destination),
            window,
            passengers: plan.passengers,
            flights: routeFlights,
            hotels,
            transfers: context?.transfers ?? [],
            outlook: context?.outlook ?? [],
            limits: plan.limits,
          });
        }),
      );
    }),
  );

  // Interleaved rather than concatenated, so the global cap below trims every
  // route evenly instead of spending the whole budget on the first one.
  const assembled = interleave(perWindow.flat().filter((group) => group.length > 0));

  // Ids are content-derived, so a duplicate means the same combination was
  // reachable twice. Keep the first and move on.
  const seen = new Set<string>();
  const unique = assembled.filter((candidate) => {
    if (seen.has(candidate.id)) return false;
    seen.add(candidate.id);
    return true;
  });

  /*
   * Who answered, and what their answers are worth.
   *
   * Read off the adapters that actually served this search rather than from
   * configuration, because a registry can be part live and part mock. `mode`
   * is what decides it: `isMock` is a boolean and cannot tell a live account
   * from a sandbox, so a Duffel test key would otherwise inherit "Live
   * price" for seats that do not exist.
   */
  const attribution = (
    part: SourceAttribution['part'],
    providerId: string,
    displayName: string,
    mode: ProviderMode,
  ): SourceAttribution => ({
    part,
    providerId,
    displayName,
    provenance: provenanceForMode(mode),
  });
  const providerSource = (
    part: SourceAttribution['part'],
    provider: { readonly metadata: ProviderMetadata },
  ) =>
    attribution(
      part,
      provider.metadata.id,
      provider.metadata.displayName,
      provider.metadata.mode ?? (provider.metadata.isMock ? 'mock' : 'live'),
    );

  /*
   * Flights are labelled from the offers themselves. A provider that mixes kinds of answer
   * stamps `offer.source` on each one, so a label never comes from a field that another search
   * can change. An offer without one is described by its provider's metadata.
   */
  const flightSources = new Map<string, SourceAttribution>();
  for (const candidate of unique.slice(0, plan.limits.maxCandidates)) {
    const { source, providerId } = candidate.flight;
    const entry = source
      ? attribution('flights', providerId, source.displayName, source.mode)
      : providerSource('flights', deps.flights);
    flightSources.set(`${entry.providerId}:${entry.provenance}`, entry);
  }

  const sources: SourceAttribution[] = [
    ...(flightSources.size > 0
      ? flightSources.values()
      : [providerSource('flights', deps.flights)]),
    providerSource('hotels', deps.hotels),
    providerSource('transfers', deps.transfers),
  ];

  const interests = await readInterestShares(plan, deps, request);

  const ranked: RankedTrip[] = [];
  const rates = deps.rates ?? fixedRates([]);

  /*
   * How current the quotes behind these results are.
   *
   * Taken against the clock the search started on, so every trip in one
   * result set is judged at the same instant rather than drifting as the
   * ranking loop runs.
   */
  const freshness = { fresh: 0, stale: 0, unknown: 0 };

  for (const candidate of unique.slice(0, plan.limits.maxCandidates)) {
    const trip = rankCandidate(candidate, request, plan.currency, issues, rates);
    if (!trip) continue;

    // A trip with no priced stay has no stay quote to be stale; its flight is
    // the only observation it rests on.
    const tripFreshness = weakestFreshness([
      freshnessOf(
        candidate.flight.observedAt,
        startedAt,
        DEFAULT_FRESHNESS.flights,
        candidate.flight.expiresAt,
      ),
      ...(candidate.hotel
        ? [freshnessOf(candidate.hotel.observedAt, startedAt, DEFAULT_FRESHNESS.hotels)]
        : []),
    ]);

    freshness[tripFreshness] += 1;

    // Attached to the trip itself, not just counted: the aggregate banner and
    // one card's own notice must never disagree, and this is the one place
    // both are computed from - the same clock, the same rule.
    const tripInterests = interests.get(candidate.destination);
    ranked.push({
      ...trip,
      ...(tripInterests ? { score: { ...trip.score, interests: tripInterests } } : {}),
      quoteFreshness: tripFreshness,
    });
  }

  const eligible = ranked
    .filter((trip) => trip.eligibility.eligible)
    .sort(compareRanked(request.partWeights));
  const ineligible = ranked
    .filter((trip) => !trip.eligibility.eligible)
    .sort(compareRanked(request.partWeights));

  // The windows that were actually priced. For a month-at-a-time vendor they
  // are read off the flights, not the ones planned up front, and the date
  // breakdown must be shown against the days that were really searched.
  const reportedPlan: SearchPlan =
    windows === plan.dateWindows ? plan : { ...plan, dateWindows: windows };

  const diagnostics: SearchDiagnostics = {
    plan: reportedPlan,
    // Asked of the adapters that actually answered, rather than assumed from
    // configuration: a registry can be part live and part mock.
    provenance: combineProvenance(sources.map((source) => source.provenance)),
    sources,
    providerCalls: budget.calls,
    /*
     * The worst any single provider was pushed to.
     *
     * There is a limiter per provider now, so there is no one number for the
     * search; the highest of them is what says whether the bound was ever
     * near its edge, which is what this diagnostic is for.
     */
    flightOffersFound,
    peakProviderConcurrency: Math.max(
      0,
      ...[...budget.pool.limiters.values(), ...sharedVendorLimiters().limiters.values()].map(
        (limiter) => limiter.peakInFlight,
      ),
    ),
    issues,
    degraded: issues.length > 0,
    candidatesAssembled: unique.length,
    candidatesEvaluated: ranked.length,
    quoteFreshness: freshness,
    eligibleCount: eligible.length,
    ineligibleCount: ineligible.length,
    durationMs: now() - startedAt,
  };

  log[issues.length > 0 ? 'warn' : 'info'](
    {
      requestId: request.requestId,
      destinations: plan.destinations.length,
      dateWindows: plan.dateWindows.length,
      providerCalls: diagnostics.providerCalls,
      assembled: diagnostics.candidatesAssembled,
      eligible: diagnostics.eligibleCount,
      issues: issues.length,
      durationMs: diagnostics.durationMs,
    },
    issues.length > 0 ? 'search completed with degraded provider coverage' : 'search completed',
  );

  return {
    results: eligible.slice(0, plan.limits.maxResults),
    nearMisses: ineligible.slice(0, plan.limits.maxNearMisses),
    overBudgetOnly: ineligible
      .filter(
        (trip) =>
          trip.eligibility.violations.length > 0 &&
          trip.eligibility.violations.every((violation) => violation.code === 'OVER_MAX_BUDGET'),
      )
      .map((trip) => trip.cost.total),
    routeOffers: collectRouteOffers(unique, plan.limits.maxSwapOptionsPerRoute),
    // From every eligible trip, deliberately - not from the page above it.
    destinationSummaries: summariseDestinations(eligible),
    ...(calendarFlights ? { calendarFlights } : {}),
    ...(otherStayLengths && otherStayLengths.length > 0 ? { otherStayLengths } : {}),
    diagnostics,
  };
}
