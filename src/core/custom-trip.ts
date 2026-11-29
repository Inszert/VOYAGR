/**
 * A visitor's own trip: an ordered list of one-way legs, each with a from, a to and a date.
 *
 * Pure and deterministic. The trip starts at the first leg's From and ends at the last leg's To;
 * they may be the same airport (a loop) or two different ones (an open jaw). Validation returns
 * reasons in words and never throws.
 */
import { isIsoDate } from '@/core/dates';

export const MIN_CUSTOM_LEGS = 2;
export const MAX_CUSTOM_LEGS = 6;

export interface CustomLeg {
  /** Airport code, any case. Empty while the visitor has not chosen yet. */
  readonly from: string;
  readonly to: string;
  /** YYYY-MM-DD, or empty while not chosen. */
  readonly date: string;
}

export interface CustomTrip {
  readonly legs: readonly CustomLeg[];
}

const norm = (code: string): string => code.trim().toUpperCase();

/** "BUD to JFK", or a placeholder for a leg not filled in yet. */
export function legName(leg: CustomLeg, index: number): string {
  const from = norm(leg.from);
  const to = norm(leg.to);
  return from && to ? `${from} to ${to}` : `Leg ${index + 1}`;
}

export function tripStart(trip: CustomTrip): string | null {
  const first = trip.legs[0];
  return first && norm(first.from) ? norm(first.from) : null;
}

export function tripEnd(trip: CustomTrip): string | null {
  const last = trip.legs[trip.legs.length - 1];
  return last && norm(last.to) ? norm(last.to) : null;
}

/** Every reason the trip cannot be searched yet, in words. Empty when it can. */
export function validateCustomTrip(trip: CustomTrip): string[] {
  const reasons: string[] = [];
  const legs = trip.legs;

  if (legs.length < MIN_CUSTOM_LEGS) {
    reasons.push(`A trip needs at least ${MIN_CUSTOM_LEGS} legs. Add another leg.`);
  }
  if (legs.length > MAX_CUSTOM_LEGS) {
    reasons.push(`A trip can have at most ${MAX_CUSTOM_LEGS} legs. Remove a leg.`);
  }

  let previousDate: string | null = null;
  legs.forEach((leg, i) => {
    const n = i + 1;
    const from = norm(leg.from);
    const to = norm(leg.to);

    if (!from || !to) {
      reasons.push(`Leg ${n} needs both a From and a To airport.`);
    } else if (from === to) {
      reasons.push(`Leg ${n} goes from ${from} to the same place. Choose a different airport.`);
    }

    if (!leg.date) {
      reasons.push(`Leg ${n} needs a date.`);
    } else if (!isIsoDate(leg.date)) {
      reasons.push(`Leg ${n} has a date that is not a real calendar date.`);
    } else {
      if (previousDate !== null && leg.date < previousDate) {
        reasons.push(`Leg ${n} is dated before leg ${n - 1}. Dates must not go backwards.`);
      }
      previousDate = leg.date;
    }
  });

  return reasons;
}
