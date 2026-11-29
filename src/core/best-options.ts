/**
 * Best options: one row per origin to destination pair, ordered.
 *
 * Pure and deterministic. No clock (the caller passes `now`), no randomness, no I/O. Every amount is
 * an integer in minor units; the per-person split is rounded to a whole minor unit straight away.
 *
 * A pair is represented by its cheapest whole trip. Pairs the caller asked about that have no stored
 * price are returned too, as `priced: false` rows after every priced one - never omitted, never blank.
 */
import { ageOf } from '@/core/freshness';
import { money, type Money } from '@/core/money';
import type { IsoDateTime } from '@/core/trip/types';

/** The most connections a trip may have and still be offered, per direction. */
export const MAX_CONNECTIONS = 3;

/** True when a trip has no more than `max` connections (default 3). A non-integer count is refused. */
export function withinStops(stops: number, max: number = MAX_CONNECTIONS): boolean {
  return Number.isInteger(stops) && stops >= 0 && stops <= max;
}

export type BestOptionsSort = 'price' | 'value' | 'stops' | 'shortest';

export const BEST_OPTIONS_SORTS: readonly { value: BestOptionsSort; label: string }[] = [
  { value: 'price', label: 'Cheapest total' },
  { value: 'value', label: 'Best value per night' },
  { value: 'stops', label: 'Fewest stops' },
  { value: 'shortest', label: 'Shortest trip' },
];

export type PriceTier = 'cheapest' | 'good_value' | 'expensive';

export const TIER_LABELS: Record<PriceTier, string> = {
  cheapest: 'Cheapest',
  good_value: 'Good value',
  expensive: 'Expensive',
};

/** One priced whole trip for one pair, as stored. */
export interface PricedCandidate {
  origin: string;
  destination: string;
  /** YYYY-MM-DD */
  departureDate: string;
  /** YYYY-MM-DD */
  returnDate: string;
  nights: number;
  /** Stops on the worse of the two directions. */
  stops: number;
  /** The whole trip for every traveller, integer minor units. */
  total: Money;
  travellers: number;
  /** True only when the total really includes the airport transfer. */
  transferIncluded: boolean;
  /** Where the way back leaves from, when the stored offer says. Absent means not stated. */
  returnFrom?: string | null;
  /** Airline code(s) as the offer states them; absent or null when it does not. */
  carrier?: string | null;
  /** Clock faces `HH:MM` where the event happens; absent or null when not stated. */
  outboundDeparts?: string | null;
  outboundArrives?: string | null;
  returnDeparts?: string | null;
  returnArrives?: string | null;
  observedAt: IsoDateTime | null;
  providerId: string;
}

export interface PairRef {
  origin: string;
  destination: string;
  /** Set only when the visitor chose to fly back from another airport, for that row alone. */
  returnFrom?: string;
}

export interface BestOptionRow {
  /** `ORIGIN-DESTINATION`, stable across renders. */
  key: string;
  origin: string;
  destination: string;
  priced: boolean;
  total: Money | null;
  perPerson: Money | null;
  travellers: number | null;
  departureDate: string | null;
  returnDate: string | null;
  nights: number | null;
  stops: number | null;
  tier: PriceTier | null;
  tierLabel: string | null;
  /** Plain words for why this row sits where it does. */
  reason: string;
  observedAt: IsoDateTime | null;
  /** Milliseconds since observed; null when unknown or the row has no price. */
  ageMs: number | null;
  providerId: string | null;
  /** How many stored candidates this pair had. */
  candidateCount: number;
  /** Where the way back leaves from; null when the offer did not say. */
  returnFrom: string | null;
  carrier: string | null;
  outboundDeparts: string | null;
  outboundArrives: string | null;
  returnDeparts: string | null;
  returnArrives: string | null;
}

export const NO_PRICE_YET = 'no price yet, check once';

export interface RankInput {
  candidates: readonly PricedCandidate[];
  /** Pairs the caller asked about; any without a candidate become unpriced rows. */
  pairs?: readonly PairRef[];
  sort?: BestOptionsSort;
  /** Epoch milliseconds, supplied by the caller. */
  now: number;
}

const cmp = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const keyOf = (origin: string, destination: string) => `${origin}-${destination}`;

/** Whole minor units per traveller, rounded half up. */
export function perPersonOf(total: Money, travellers: number): Money {
  const n = Math.max(1, Math.trunc(travellers));
  return money(Math.floor((total.amount * 2 + n) / (2 * n)), total.currency);
}

function candidateOrder(a: PricedCandidate, b: PricedCandidate): number {
  return (
    cmp(a.total.amount, b.total.amount) ||
    cmp(a.stops, b.stops) ||
    cmp(perPersonOf(a.total, a.travellers).amount, perPersonOf(b.total, b.travellers).amount) ||
    cmpStr(a.departureDate, b.departureDate) ||
    cmpStr(a.returnDate, b.returnDate) ||
    cmpStr(a.providerId, b.providerId)
  );
}

function reasonFor(c: PricedCandidate, sort: BestOptionsSort): string {
  const tail = c.transferIncluded ? ', transfer included' : ', flights only';
  switch (sort) {
    case 'value':
      return `lowest price per night${tail}`;
    case 'stops':
      return c.stops === 0
        ? `non-stop, then cheapest${tail}`
        : `fewest stops (${c.stops}), then cheapest${tail}`;
    case 'shortest':
      return `shortest trip (${c.nights} night${c.nights === 1 ? '' : 's'}), then cheapest${tail}`;
    default:
      return c.transferIncluded
        ? 'cheapest whole trip including the airport transfer'
        : 'cheapest whole trip, flights only';
  }
}

/**
 * Tier from the spread of the priced rows, per currency (a spread across currencies would be a guess).
 *
 * - the lowest total (ties included) is `cheapest`;
 * - within 10 percent of the cheapest, or in the lower 40 percent of the spread, `good_value`;
 * - anything else is `expensive`.
 * Integer cross-multiplication throughout. A currency with a single row gets `cheapest`.
 */
function tiersFor(totals: readonly Money[]): PriceTier[] {
  const byCurrency = new Map<string, number[]>();
  for (const t of totals) {
    const list = byCurrency.get(t.currency) ?? [];
    list.push(t.amount);
    byCurrency.set(t.currency, list);
  }
  return totals.map((t) => {
    const amounts = byCurrency.get(t.currency) ?? [t.amount];
    const lo = Math.min(...amounts);
    const hi = Math.max(...amounts);
    if (t.amount === lo) return 'cheapest';
    if (t.amount * 100 <= lo * 110) return 'good_value';
    if ((t.amount - lo) * 5 <= (hi - lo) * 2) return 'good_value';
    return 'expensive';
  });
}

function sortKey(sort: BestOptionsSort, a: BestOptionRow, b: BestOptionRow): number {
  const ca = a.total as Money;
  const cb = b.total as Money;
  const cur = cmpStr(ca.currency, cb.currency);
  const price = cmp(ca.amount, cb.amount);
  // Price (above), then stops, then date; the per-person figure only breaks what is still tied.
  const tie =
    cmp(a.stops ?? 0, b.stops ?? 0) ||
    cmp(a.perPerson?.amount ?? 0, b.perPerson?.amount ?? 0) ||
    cmpStr(a.departureDate ?? '', b.departureDate ?? '') ||
    cmpStr(a.origin, b.origin) ||
    cmpStr(a.destination, b.destination);
  switch (sort) {
    case 'value': {
      const na = Math.max(1, a.nights ?? 1);
      const nb = Math.max(1, b.nights ?? 1);
      return cur || cmp(ca.amount * nb, cb.amount * na) || price || tie;
    }
    case 'stops':
      return cmp(a.stops ?? 0, b.stops ?? 0) || cur || price || tie;
    case 'shortest':
      return cmp(a.nights ?? 0, b.nights ?? 0) || cur || price || tie;
    default:
      return cur || price || tie;
  }
}

export function rankBestOptions(input: RankInput): BestOptionRow[] {
  const sort = input.sort ?? 'price';
  const groups = new Map<string, PricedCandidate[]>();
  for (const c of input.candidates) {
    if (!Number.isInteger(c.total.amount)) continue;
    if (!withinStops(c.stops)) continue;
    const k = keyOf(c.origin, c.destination);
    const list = groups.get(k) ?? [];
    list.push(c);
    groups.set(k, list);
  }

  const base = [...groups.entries()].map(([k, list]) => {
    // One currency per pair: the alphabetically first, so the choice is the same on every run.
    const currency = list.map((c) => c.total.currency).sort(cmpStr)[0]!;
    const best = list.filter((c) => c.total.currency === currency).sort(candidateOrder)[0]!;
    return { k, best, count: list.length };
  });
  const tiers = tiersFor(base.map((p) => p.best.total));

  const priced: BestOptionRow[] = base.map((p, i) => {
    const c = p.best;
    const tier = tiers[i] ?? null;
    return {
      key: p.k,
      origin: c.origin,
      destination: c.destination,
      priced: true,
      total: c.total,
      perPerson: perPersonOf(c.total, c.travellers),
      travellers: Math.max(1, c.travellers),
      departureDate: c.departureDate,
      returnDate: c.returnDate,
      nights: c.nights,
      stops: c.stops,
      tier,
      tierLabel: tier ? TIER_LABELS[tier] : null,
      reason: reasonFor(c, sort),
      observedAt: c.observedAt,
      ageMs: ageOf(c.observedAt, input.now),
      providerId: c.providerId,
      candidateCount: p.count,
      returnFrom: c.returnFrom ?? null,
      carrier: c.carrier ?? null,
      outboundDeparts: c.outboundDeparts ?? null,
      outboundArrives: c.outboundArrives ?? null,
      returnDeparts: c.returnDeparts ?? null,
      returnArrives: c.returnArrives ?? null,
    };
  });
  priced.sort((a, b) => sortKey(sort, a, b));

  const seen = new Set(priced.map((r) => r.key));
  const unpriced: BestOptionRow[] = [];
  for (const p of input.pairs ?? []) {
    const k = keyOf(p.origin, p.destination);
    if (seen.has(k)) continue;
    seen.add(k);
    unpriced.push({
      key: k,
      origin: p.origin,
      destination: p.destination,
      priced: false,
      total: null,
      perPerson: null,
      travellers: null,
      departureDate: null,
      returnDate: null,
      nights: null,
      stops: null,
      tier: null,
      tierLabel: null,
      reason: NO_PRICE_YET,
      observedAt: null,
      ageMs: null,
      providerId: null,
      candidateCount: 0,
      returnFrom: null,
      carrier: null,
      outboundDeparts: null,
      outboundArrives: null,
      returnDeparts: null,
      returnArrives: null,
    });
  }
  unpriced.sort((a, b) => cmpStr(a.origin, b.origin) || cmpStr(a.destination, b.destination));

  return [...priced, ...unpriced];
}
