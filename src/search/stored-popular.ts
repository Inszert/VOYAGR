import { format } from '@/core/money';
import type { PricedCandidate } from '@/core/best-options';
import type { KiwiOffersRepository } from '@/db/repository';
import type { HomeCard } from '@/components/home/card-data';
import type { PopularNowInput } from '@/components/home/popular-now-data';
import { countryNameOf, countryOfAirport } from './country-prices';
import { resolveDestinationNames } from './destination-names';
import { loadStoredCandidates } from './stored-prices';

/**
 * "Popular right now" from stored rows, for the day the worker has written no discovery snapshot.
 *
 * The same rows the Explore pages store: one cheapest stored trip per destination, over the
 * visitor's default origins and dates. Flights only, so the card says what is not in the price.
 * Nothing is priced here; the amount is the offer's own.
 */

export interface StoredPopular {
  readonly inputs: PopularNowInput[];
  /** The origin each card's price is from, by destination code. */
  readonly originByCode: ReadonlyMap<string, string>;
}

/** The cheapest candidate per destination, in one currency (the first alphabetically). */
export function cheapestPerDestination(candidates: readonly PricedCandidate[]): PricedCandidate[] {
  const currency = candidates.map((c) => c.total.currency).sort()[0];
  const best = new Map<string, PricedCandidate>();
  for (const c of candidates) {
    if (c.total.currency !== currency) continue;
    const have = best.get(c.destination);
    if (
      !have ||
      c.total.amount < have.total.amount ||
      (c.total.amount === have.total.amount && c.origin < have.origin)
    ) {
      best.set(c.destination, c);
    }
  }
  return [...best.values()].sort(
    (a, b) => a.total.amount - b.total.amount || (a.destination < b.destination ? -1 : 1),
  );
}

export async function loadStoredPopular(
  repository: KiwiOffersRepository,
  defaults: Readonly<Record<string, string>>,
  localImages: Readonly<Record<string, { blur: string }>>,
  compareHref: (destination: string, origin: string) => string,
): Promise<StoredPopular> {
  const origins = (defaults.origins ?? 'KSC,BUD')
    .split(',')
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);
  const earliestDeparture = defaults.earliestDeparture ?? defaults.departureDate;
  const latestReturn = defaults.latestReturn ?? defaults.returnDate;
  if (!earliestDeparture || !latestReturn) return { inputs: [], originByCode: new Map() };

  const found = cheapestPerDestination(
    await loadStoredCandidates(repository, {
      origins,
      passengers: Number(defaults.passengers) || 1,
      currency: defaults.currency || 'EUR',
      earliestDeparture,
      latestReturn,
      minNights: Number(defaults.minNights) || 1,
    }),
  );
  const names = resolveDestinationNames(found.map((c) => c.destination));

  const originNames = resolveDestinationNames([...new Set(found.map((c) => c.origin))]);
  const inputs = found.map((c): PopularNowInput => {
    const local = localImages[c.destination];
    const country = countryOfAirport(c.destination);
    const card: HomeCard = {
      code: c.destination,
      name: names[c.destination] ?? c.destination,
      country: (country && countryNameOf(country)) || country || '',
      label: `from ${format(c.total)}`,
      href: compareHref(c.destination, c.origin),
      actionLabel: 'Search trips to',
      aboutHref: `/destinations/${c.destination.toLowerCase()}`,
      reason: `Cheapest stored price from ${c.origin}`,
      weather: null,
      bestScore: null,
      savings: null,
      image: local ? { kind: 'local', blur: local.blur } : null,
    };
    return {
      card,
      total: c.total,
      stops: c.stops,
      // Kiwi prices the flights only.
      excluded: ['hotel', 'transfer'],
      tier: null,
      origin: { code: c.origin, name: originNames[c.origin] ?? c.origin },
    };
  });
  return { inputs, originByCode: new Map(found.map((c) => [c.destination, c.origin])) };
}
