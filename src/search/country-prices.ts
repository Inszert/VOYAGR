import {
  cheapestByCountry,
  type CountryPrice,
  type CountryPriceOffer,
} from '@/core/country-prices';
import { resolveAirport, allAirports } from '@/providers/reference/airports';
import {
  loadBestOptions,
  type BestOptionsCoverage,
  type BestOptionsDeps,
  type BestOptionsRequest,
} from './best-options-loader';
import { asCountryOffers, loadStoredCandidates } from './stored-prices';
import type { KiwiOffersRepository } from '@/db/repository';

/**
 * Anywhere's first step: the cheapest countries reachable from the chosen departure airports.
 *
 * Stored prices come first (`countryPricesFromOffers`, over whatever the page already holds, for
 * example the discovery snapshot's per-destination cheapest). `loadCountryPrices` then asks for the
 * countries that have nothing yet, one representative airport each, through the best-options
 * loader, so it reads storage first and spends at most its live-call cap (6) per page view.
 *
 * Nothing here computes a price: the grouping is `core/country-prices.ts`.
 */

/** The country (ISO 3166-1 alpha-2) of an airport code, or null when the catalogue does not say. */
export function countryOfAirport(code: string): string | null {
  return resolveAirport(code)?.country ?? null;
}

export function countryNameOf(country: string): string | null {
  const hit = allAirports().find((airport) => airport.country === country);
  return hit?.countryName ?? null;
}

export function countryPricesFromOffers<T extends CountryPriceOffer>(
  offers: readonly T[],
): CountryPrice<T>[] {
  return cheapestByCountry(offers, countryOfAirport);
}

const SIZE_RANK = { large: 0, medium: 1, small: 2 } as const;

/**
 * One airport per country, the largest first (then by code), for countries not in `skip`.
 * At most `limit`; the same input always gives the same list.
 */
export function representativeAirports(skip: ReadonlySet<string>, limit: number): string[] {
  const best = new Map<string, { code: string; size: number }>();
  for (const airport of allAirports()) {
    if (!airport.country || skip.has(airport.country)) continue;
    const size = SIZE_RANK[airport.size];
    const have = best.get(airport.country);
    if (!have || size < have.size || (size === have.size && airport.code < have.code)) {
      best.set(airport.country, { code: airport.code, size });
    }
  }
  return [...best.values()]
    .sort((a, b) => a.size - b.size || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    .slice(0, limit)
    .map((value) => value.code);
}

/**
 * The countries the offers store already prices from these origins: no provider call at all.
 * Rows are whatever Explore, Popular or the recommendation build stored; the cheapest per
 * country is the grouping in `core/country-prices.ts`.
 */
export async function storedCountryOffers(
  repository: KiwiOffersRepository,
  request: Omit<BestOptionsRequest, 'destinations'>,
): Promise<CountryPriceOffer[]> {
  return asCountryOffers(await loadStoredCandidates(repository, request));
}

export interface CountryPricesLoad {
  readonly countries: readonly CountryPrice<CountryPriceOffer>[];
  readonly coverage: BestOptionsCoverage;
}

/**
 * Stored and live prices for the countries `known` does not cover yet, merged with `known`.
 * The representative airports are chosen here, one per uncovered country.
 */
export async function loadCountryPrices(
  request: Omit<BestOptionsRequest, 'destinations'>,
  deps: BestOptionsDeps,
  known: readonly CountryPriceOffer[] = [],
  destinationLimit = 40,
): Promise<CountryPricesLoad> {
  // What storage already prices counts as known, so those countries cost no live call.
  const stored = await storedCountryOffers(deps.repository, request);
  const everything = [...known, ...stored];
  const covered = new Set(
    everything
      .map((offer) => countryOfAirport(offer.destination))
      .filter((country): country is string => country !== null),
  );
  const destinations = representativeAirports(covered, destinationLimit);
  const loaded = await loadBestOptions({ ...request, destinations }, deps);
  const found: CountryPriceOffer[] = loaded.candidates.map((c) => ({
    destination: c.destination,
    total: c.total,
    stops: c.stops,
  }));
  return {
    countries: countryPricesFromOffers([...everything, ...found]),
    coverage: loaded.coverage,
  };
}
