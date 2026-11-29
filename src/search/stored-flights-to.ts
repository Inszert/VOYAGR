import { formatWhole } from '@/search/day-prices-json';
import type { KiwiOffersRepository } from '@/db/repository';
import { resolveDestinationNames } from './destination-names';
import { loadStoredCandidates } from './stored-prices';

/**
 * Every stored flight to one destination, from the default origins and dates, read without asking
 * a provider. One row per origin and pair of dates, cheapest first. The amount is the offer's own;
 * nothing is priced here.
 */

export interface StoredFlightRow {
  readonly origin: string;
  readonly originName: string;
  readonly departureDate: string;
  readonly returnDate: string;
  readonly nights: number;
  /** Already formatted from the offer's own `Money`. */
  readonly price: string;
  /** For ordering and tests only; never shown or recomputed. */
  readonly amount: number;
  readonly currency: string;
  readonly travellers: number;
  /** How old the stored row is, or null when it carries no fetch time. */
  readonly ageMs: number | null;
}

const MAX_ROWS = 10;

export async function loadStoredFlightsTo(
  repository: KiwiOffersRepository,
  options: {
    destination: string;
    origins: readonly string[];
    earliestDeparture: string;
    latestReturn: string;
    passengers: number;
    currency: string;
    /** The instant "checked N h ago" is measured from; the caller owns the clock. */
    nowMs: number;
  },
): Promise<StoredFlightRow[]> {
  const destination = options.destination.toUpperCase();
  const candidates = (
    await loadStoredCandidates(repository, {
      origins: options.origins,
      passengers: options.passengers,
      currency: options.currency,
      earliestDeparture: options.earliestDeparture,
      latestReturn: options.latestReturn,
      minNights: 1,
    })
  ).filter((c) => c.destination === destination);

  // The same pair is stored under its group key and under the pair itself: keep the cheapest.
  const best = new Map<string, (typeof candidates)[number]>();
  for (const c of candidates) {
    const key = `${c.origin}|${c.departureDate}|${c.returnDate}`;
    const have = best.get(key);
    if (!have || c.total.amount < have.total.amount) best.set(key, c);
  }

  const sorted = [...best.values()].sort(
    (a, b) =>
      a.total.amount - b.total.amount ||
      (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0) ||
      (a.departureDate < b.departureDate ? -1 : 1),
  );
  const names = resolveDestinationNames([...new Set(sorted.map((c) => c.origin))]);

  return sorted.slice(0, MAX_ROWS).map((c) => ({
    origin: c.origin,
    originName: names[c.origin] ?? c.origin,
    departureDate: c.departureDate,
    returnDate: c.returnDate,
    nights: c.nights,
    price: formatWhole(c.total),
    amount: c.total.amount,
    currency: c.total.currency,
    travellers: c.travellers,
    ageMs: c.observedAt ? options.nowMs - Date.parse(c.observedAt) : null,
  }));
}
