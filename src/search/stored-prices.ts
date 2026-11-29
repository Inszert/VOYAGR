import { addDays } from '@/core/dates';
import { MAX_CONNECTIONS, withinStops } from '@/core/best-options';
import type { PricedCandidate } from '@/core/best-options';
import type { CountryPriceOffer } from '@/core/country-prices';
import type { FlightOffer, IsoDate } from '@/core/trip/types';
import type { KiwiOffersRepository } from '@/db/repository';
import { getLogger } from '@/lib/logger';
import { KIWI_OFFERS_SCHEMA_VERSION } from '@/providers/flights/kiwi-read-path';
import { candidateFromOffer } from './best-options-loader';

/**
 * Stored prices, read without asking anyone.
 *
 * Every live Kiwi answer lands in the offers store, under its group key and under each real pair
 * (see `storeRealPairs`). This reads those rows for a set of origins and a departure window and
 * turns every offer back into a candidate from what the offer itself says: which airports it
 * flies, which dates, what it costs. The row's own `destination` is never trusted, because an
 * older row is keyed by a group such as "AYT,MLA@1-30".
 *
 * No provider call, no clock, no arithmetic on a price: a candidate carries the offer's own
 * integer amount.
 */

const log = getLogger('search.stored-prices');

export interface StoredPricesQuery {
  readonly origins: readonly string[];
  readonly passengers: number;
  readonly currency: string;
  /** Earliest day a trip may leave. */
  readonly earliestDeparture: IsoDate;
  /** Latest day a trip may be home. */
  readonly latestReturn: IsoDate;
  readonly minNights: number;
}

/** A stored offer is JSON the reader must not trust. */
function looksLikeOffer(value: unknown): value is FlightOffer {
  const offer = value as Partial<FlightOffer> | null;
  return (
    typeof offer === 'object' &&
    offer !== null &&
    typeof offer.price?.amount === 'number' &&
    Number.isInteger(offer.price.amount) &&
    offer.price.amount >= 0 &&
    typeof offer.price.currency === 'string' &&
    Array.isArray(offer.outbound?.segments) &&
    Array.isArray(offer.inbound?.segments)
  );
}

export async function loadStoredCandidates(
  repository: KiwiOffersRepository,
  query: StoredPricesQuery,
): Promise<PricedCandidate[]> {
  const origins = [...new Set(query.origins.map((code) => code.toUpperCase()))];
  if (origins.length === 0) return [];
  // The last day a trip of the shortest length can still leave and be home by the latest return.
  const lastDeparture = addDays(query.latestReturn, -Math.max(0, query.minNights));
  const departTo =
    lastDeparture < query.earliestDeparture ? query.earliestDeparture : lastDeparture;

  let rows;
  try {
    rows = await repository.listForOrigins({
      origins,
      adults: query.passengers,
      currency: query.currency.toUpperCase(),
      departFrom: query.earliestDeparture,
      departTo,
    });
  } catch (error) {
    log.warn({ err: error }, 'stored prices could not be read');
    return [];
  }

  const wanted = new Set(origins);
  const out: PricedCandidate[] = [];
  for (const row of rows) {
    if (row.schemaVersion !== KIWI_OFFERS_SCHEMA_VERSION || !Array.isArray(row.offers)) continue;
    for (const offer of row.offers as unknown[]) {
      if (!looksLikeOffer(offer)) continue;
      let candidate: PricedCandidate | null = null;
      try {
        candidate = candidateFromOffer(offer, query.passengers);
      } catch {
        continue;
      }
      if (!candidate || !wanted.has(candidate.origin)) continue;
      if (!withinStops(candidate.stops, MAX_CONNECTIONS)) continue;
      if (candidate.departureDate < query.earliestDeparture) continue;
      if (candidate.returnDate > query.latestReturn) continue;
      out.push(candidate);
    }
  }
  return out;
}

/** Candidates as the plain offers the country grouping reads. */
export function asCountryOffers(candidates: readonly PricedCandidate[]): CountryPriceOffer[] {
  return candidates.map((c) => ({ destination: c.destination, total: c.total, stops: c.stops }));
}
