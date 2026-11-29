import { addDays, addMonths, daysBetween } from './dates';
import type { IsoDate } from './trip/types';
import { err, ok, type Result } from '@/lib/result';

/**
 * A saved-search "example": a few origins, a destination (or anywhere), a month range and one or
 * more trip lengths, each with a tolerance. `expandExample` turns it into the concrete searches
 * the app runs and keeps the cheapest of.
 *
 * Pure: no clock, no randomness, no I/O. Dates are `YYYY-MM-DD` strings moved with `dates.ts`.
 */

export const MAX_ORIGINS = 5;
/** Most concrete searches one example may produce. The rest are counted, never hidden. */
export const MAX_CONCRETE_SEARCHES = 200;
export const DEFAULT_DEPARTURE_STEP_DAYS = 7;

export interface TripLength {
  /** Middle of the range, in nights. */
  readonly centre: number;
  /** Plus or minus this many nights. At least 1. */
  readonly tolerance: number;
}

export interface ExampleSearch {
  /** 1 to 5 IATA codes. */
  readonly origins: readonly string[];
  /** 'anywhere' or a non-empty list of IATA codes. */
  readonly destination: 'anywhere' | readonly string[];
  /** First month, `YYYY-MM`. */
  readonly firstMonth: string;
  /** Last month, `YYYY-MM`, not before the first. */
  readonly lastMonth: string;
  /** One or more trip lengths, for example 5 plus or minus 3 and 10 plus or minus 3. */
  readonly tripLengths: readonly TripLength[];
  /** Days between departure dates. Default 7. */
  readonly departureStepDays?: number;
}

export interface ConcreteSearch {
  readonly origin: string;
  /** One code, or 'anywhere'. */
  readonly destination: string;
  readonly departureDate: IsoDate;
  readonly returnDate: IsoDate;
  readonly nights: number;
}

export interface Expansion {
  /** At most `MAX_CONCRETE_SEARCHES`, in a fixed order. */
  readonly searches: readonly ConcreteSearch[];
  /** Every search the example describes, before the cap. */
  readonly total: number;
  /** `total` minus `searches.length`. Zero when nothing was cut. */
  readonly leftOut: number;
}

const IATA = /^[A-Z]{3}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function isWhole(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n);
}

/** The reasons an example cannot run, in words. Empty when it is fine. Never throws. */
export function validateExample(example: ExampleSearch): string[] {
  const reasons: string[] = [];
  const origins = Array.isArray(example.origins) ? example.origins : [];

  if (origins.length === 0) reasons.push('Name at least one place to leave from.');
  if (origins.length > MAX_ORIGINS) {
    reasons.push(`Use at most ${MAX_ORIGINS} places to leave from; this has ${origins.length}.`);
  }
  for (const code of origins) {
    if (typeof code !== 'string' || !IATA.test(code)) {
      reasons.push(`"${String(code)}" is not an airport code (three capital letters).`);
    }
  }
  if (new Set(origins).size !== origins.length) {
    reasons.push('A place to leave from is listed more than once.');
  }

  if (example.destination !== 'anywhere') {
    const list = Array.isArray(example.destination) ? example.destination : [];
    if (list.length === 0) reasons.push('Name a destination, or choose anywhere.');
    for (const code of list) {
      if (typeof code !== 'string' || !IATA.test(code)) {
        reasons.push(`"${String(code)}" is not an airport code (three capital letters).`);
      } else if (origins.includes(code)) {
        reasons.push(`${code} is both a place to leave from and a destination.`);
      }
    }
  }

  const firstOk = typeof example.firstMonth === 'string' && MONTH.test(example.firstMonth);
  const lastOk = typeof example.lastMonth === 'string' && MONTH.test(example.lastMonth);
  if (!firstOk) reasons.push(`"${String(example.firstMonth)}" is not a month (YYYY-MM).`);
  if (!lastOk) reasons.push(`"${String(example.lastMonth)}" is not a month (YYYY-MM).`);
  if (firstOk && lastOk && example.lastMonth < example.firstMonth) {
    reasons.push(
      `The last month ${example.lastMonth} is before the first month ${example.firstMonth}.`,
    );
  }

  const lengths = Array.isArray(example.tripLengths) ? example.tripLengths : [];
  if (lengths.length === 0) reasons.push('Give at least one trip length.');
  for (const length of lengths) {
    if (!isWhole(length?.centre) || length.centre < 1) {
      reasons.push('A trip length needs a whole number of days, at least 1.');
    }
    if (!isWhole(length?.tolerance) || length.tolerance < 1) {
      reasons.push(
        'A trip length needs a tolerance of at least 1 day; 0 would search one length only.',
      );
    }
  }

  const step = example.departureStepDays ?? DEFAULT_DEPARTURE_STEP_DAYS;
  if (!isWhole(step) || step < 1 || step > 365) {
    reasons.push('The days between departures must be a whole number from 1 to 365.');
  }

  return reasons;
}

/** Every distinct night count the lengths allow, ascending. A range never goes below 1 night. */
function nightCounts(lengths: readonly TripLength[]): number[] {
  const set = new Set<number>();
  for (const { centre, tolerance } of lengths) {
    for (let n = Math.max(1, centre - tolerance); n <= centre + tolerance; n += 1) set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * The concrete searches for an example.
 *
 * Order, which decides what survives the cap: departure date, then origin (as listed), then
 * nights ascending. The first 200 therefore cover the earliest departures for every origin and
 * length; the count left out is reported, never dropped quietly.
 */
export function expandExample(example: ExampleSearch): Result<Expansion, string[]> {
  const reasons = validateExample(example);
  if (reasons.length > 0) return err(reasons);

  const step = example.departureStepDays ?? DEFAULT_DEPARTURE_STEP_DAYS;
  const first = `${example.firstMonth}-01` as IsoDate;
  const last = addDays(addMonths(`${example.lastMonth}-01` as IsoDate, 1), -1);
  const span = daysBetween(first, last);

  const nights = nightCounts(example.tripLengths);
  const destinations = example.destination === 'anywhere' ? ['anywhere'] : example.destination;

  const total =
    (Math.floor(span / step) + 1) * example.origins.length * nights.length * destinations.length;

  const searches: ConcreteSearch[] = [];
  outer: for (let offset = 0; offset <= span; offset += step) {
    const departureDate = addDays(first, offset);
    for (const origin of example.origins) {
      for (const n of nights) {
        for (const destination of destinations) {
          if (searches.length >= MAX_CONCRETE_SEARCHES) break outer;
          searches.push({
            origin,
            destination,
            departureDate,
            returnDate: addDays(departureDate, n),
            nights: n,
          });
        }
      }
    }
  }

  return ok({ searches, total, leftOut: total - searches.length });
}
