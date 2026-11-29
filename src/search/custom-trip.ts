/**
 * Prices a visitor's own trip, one leg at a time.
 *
 * Each leg is a one-way flight. The stored price is read first; only a leg with no stored price
 * makes a live call, and live calls stop at `CUSTOM_TRIP_CALL_CAP` per page view. The total is the
 * sum of the leg prices in one currency, in integer minor units, via `src/core/money.ts`. A leg
 * with no price (none stored, none live, over the cap, or in another currency) makes the total
 * "not complete" and is named; a partial sum is never presented as the total.
 */
import { legName, type CustomLeg, type CustomTrip } from '@/core/custom-trip';
import { localDate } from '@/core/dates';
import { sum, type Money } from '@/core/money';
import type { OneWayFare } from '@/core/trip/types';
import { loadOneWayMonth, type OneWayLoadDeps } from '@/search/one-way';

export const CUSTOM_TRIP_CALL_CAP = 6;

export type LegSource = 'stored' | 'live';

export interface LegPrice {
  readonly index: number;
  readonly name: string;
  readonly price: Money | null;
  readonly source: LegSource | null;
  /** Why there is no price, in words. Null when there is one. */
  readonly reason: string | null;
}

export type CustomTripPrice =
  | { readonly complete: true; readonly total: Money; readonly legs: readonly LegPrice[] }
  | {
      readonly complete: false;
      readonly total: null;
      readonly legs: readonly LegPrice[];
      /** The names of the legs without a price. */
      readonly missing: readonly string[];
    };

export interface CustomTripDeps {
  /** The stored price for one leg, or null. */
  readonly stored: (leg: CustomLeg) => Promise<Money | null>;
  /** One live lookup for one leg, or null. Called at most `maxLiveCalls` times. */
  readonly live: (leg: CustomLeg) => Promise<Money | null>;
  readonly currency: string;
  readonly maxLiveCalls?: number;
}

export async function priceCustomTrip(
  trip: CustomTrip,
  deps: CustomTripDeps,
): Promise<CustomTripPrice> {
  const currency = deps.currency.toUpperCase();
  const cap = Math.min(deps.maxLiveCalls ?? CUSTOM_TRIP_CALL_CAP, CUSTOM_TRIP_CALL_CAP);
  let liveCalls = 0;
  const legs: LegPrice[] = [];

  for (const [index, leg] of trip.legs.entries()) {
    const name = legName(leg, index);
    const none = (reason: string): LegPrice => ({
      index,
      name,
      price: null,
      source: null,
      reason,
    });

    if (!leg.from.trim() || !leg.to.trim() || !leg.date) {
      legs.push(none('The leg is not filled in.'));
      continue;
    }

    let found: { price: Money; source: LegSource } | null = null;
    let wrongCurrency = false;

    const stored = await deps.stored(leg);
    if (stored) {
      if (stored.currency === currency) found = { price: stored, source: 'stored' };
      else wrongCurrency = true;
    }

    if (!found) {
      if (liveCalls >= cap) {
        legs.push(none('No stored price, and this page has used its live lookups.'));
        continue;
      }
      liveCalls += 1;
      const live = await deps.live(leg);
      if (live) {
        if (live.currency === currency) found = { price: live, source: 'live' };
        else wrongCurrency = true;
      }
    }

    legs.push(
      found
        ? { index, name, price: found.price, source: found.source, reason: null }
        : none(wrongCurrency ? `The price is not in ${currency}.` : 'No price found yet.'),
    );
  }

  const missing = legs.filter((l) => l.price === null).map((l) => l.name);
  if (missing.length > 0 || legs.length === 0) {
    return { complete: false, total: null, legs, missing };
  }
  return {
    complete: true,
    total: sum(
      legs.map((l) => l.price as Money),
      currency,
    ),
    legs,
  };
}

/** A live lookup backed by a provider's one-way month: the cheapest fare on the leg's date. */
export function liveLegLookup(
  deps: OneWayLoadDeps,
  options: { currency: string; passengers: number },
): CustomTripDeps['live'] {
  return async (leg) => {
    const fares = await loadOneWayMonth(
      {
        origin: leg.from.trim().toUpperCase(),
        destination: leg.to.trim().toUpperCase(),
        month: leg.date.slice(0, 7),
        currency: options.currency,
        passengers: options.passengers,
      },
      deps,
    );
    let best: OneWayFare | null = null;
    for (const fare of fares) {
      const first = fare.leg.segments[0];
      if (!first || localDate(first.departsAt) !== leg.date) continue;
      if (fare.price.currency !== options.currency.toUpperCase()) continue;
      if (!best || fare.price.amount < best.price.amount) best = fare;
    }
    return best ? best.price : null;
  };
}
