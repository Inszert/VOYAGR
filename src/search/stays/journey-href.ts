/**
 * Where the front page's "what are you looking for" choice goes.
 *
 * Flights goes to the explorer with the form as it is. The other two go to the
 * stays journey, in the URL shape that page already reads (`destination`,
 * `destinationCode`, `checkIn`, `checkOut`, `adults`, and for flights as well
 * `with=flights` with the flight form's own `origins`, `destinations`,
 * `earliestDeparture`, `latestReturn`). Nothing here is a price.
 *
 * A stay needs one place. When the search names none or several (the default is
 * "everywhere we can price") the stay is not guessed from the first of them:
 * the link carries no destination and no dates, and the stays page opens on its
 * own start screen where a city is chosen.
 */

export type JourneyKind = 'flights' | 'both' | 'stays';

export const JOURNEY_LABEL: Record<JourneyKind, string> = {
  flights: 'Flights',
  both: 'Flights + hotels',
  stays: 'Hotels',
};

export interface JourneyPlace {
  readonly code: string;
  readonly name: string;
}

function first(value: string | null | undefined): string {
  return (value ?? '').trim();
}

export function journeyHref(
  kind: JourneyKind,
  form: ReadonlyMap<string, string> | URLSearchParams,
  places: readonly JourneyPlace[],
): string {
  const get = (key: string) => first(form.get(key));

  if (kind === 'flights') {
    const next = new URLSearchParams();
    for (const [key, value] of form.entries()) next.append(key, value);
    return `/explore?${next.toString()}`;
  }

  const next = new URLSearchParams();
  if (kind === 'both') next.set('with', 'flights');

  const codes = get('destinations')
    .split(',')
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);
  // One real airport. "ANYWHERE" and a region are single words but not a place to stay.
  const only = codes.length === 1 ? codes[0]! : null;
  const code = only && places.some((p) => p.code.toUpperCase() === only) ? only : null;

  if (code) {
    const place = places.find((p) => p.code.toUpperCase() === code);
    next.set('destination', place?.name ?? code);
    next.set('destinationCode', code);
    const checkIn = get('departureDate');
    const checkOut = get('returnDate');
    if (checkIn && checkOut) {
      next.set('checkIn', checkIn);
      next.set('checkOut', checkOut);
      next.set('dates', 'confirmed');
    }
    const adults = get('passengers');
    if (adults) next.set('adults', adults);
  }

  if (kind === 'both') {
    const origins = get('origins');
    if (origins) next.set('origins', origins);
    if (code) next.set('destinations', code);
    const leave = get('departureDate');
    const back = get('returnDate');
    if (code && leave && back) {
      next.set('earliestDeparture', leave);
      next.set('latestReturn', back);
    }
  }

  return `/stays?${next.toString()}`;
}
