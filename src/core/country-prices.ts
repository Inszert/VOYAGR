/**
 * Anywhere, first step: the cheapest place per COUNTRY.
 *
 * Pure and deterministic. No clock, no I/O, no randomness. Every amount is an integer in minor
 * units and is only compared, never added or converted. The caller says which country an airport is
 * in (`countryOf`); this module never guesses one, and an airport with no known country is left out
 * rather than put somewhere.
 *
 * Order, so the same input always gives the same list: currency (a spread across currencies would
 * be a guess), then price, then stops, then country code. Trips with more than `MAX_CONNECTIONS`
 * connections are not offered.
 */
import { MAX_CONNECTIONS, withinStops } from '@/core/best-options';
import type { Money } from '@/core/money';

/** The least a priced place must say to be grouped. */
export interface CountryPriceOffer {
  /** The destination airport code. */
  destination: string;
  total: Money;
  /** Connections on the worse of the two directions. */
  stops: number;
}

export interface CountryPrice<T extends CountryPriceOffer = CountryPriceOffer> {
  /** The country code `countryOf` returned (ISO 3166-1 alpha-2 in the app). */
  country: string;
  /** The cheapest offer in that country; the tie-break is fewer stops, then airport code. */
  cheapest: T;
  /** How many distinct airports in that country had a price. */
  airports: number;
}

const cmp = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function offerOrder(a: CountryPriceOffer, b: CountryPriceOffer): number {
  return (
    cmp(a.total.amount, b.total.amount) ||
    cmp(a.stops, b.stops) ||
    cmpStr(a.destination, b.destination)
  );
}

export function cheapestByCountry<T extends CountryPriceOffer>(
  offers: readonly T[],
  countryOf: (airport: string) => string | null,
  maxStops: number = MAX_CONNECTIONS,
): CountryPrice<T>[] {
  const groups = new Map<string, T[]>();
  for (const offer of offers) {
    if (!Number.isInteger(offer.total.amount) || offer.total.amount < 0) continue;
    if (!withinStops(offer.stops, maxStops)) continue;
    const country = countryOf(offer.destination);
    if (!country) continue;
    const list = groups.get(country) ?? [];
    list.push(offer);
    groups.set(country, list);
  }

  const rows: CountryPrice<T>[] = [];
  for (const [country, list] of groups) {
    // One currency per country: the alphabetically first, so the choice is the same on every run.
    const currency = list.map((o) => o.total.currency).sort(cmpStr)[0]!;
    const same = list.filter((o) => o.total.currency === currency).sort(offerOrder);
    rows.push({
      country,
      cheapest: same[0]!,
      airports: new Set(same.map((o) => o.destination)).size,
    });
  }

  return rows.sort(
    (a, b) =>
      cmpStr(a.cheapest.total.currency, b.cheapest.total.currency) ||
      offerOrder(a.cheapest, b.cheapest) ||
      cmpStr(a.country, b.country),
  );
}
