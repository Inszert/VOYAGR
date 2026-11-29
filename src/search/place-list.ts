import { parseWorldRegion } from './world-region-list';

/**
 * The places in a From or To field, as a list.
 *
 * Pure: it reads a string (a URL value, a form value, what a chip field submits)
 * and says what places it holds, or what is wrong with it. The URL shape is
 * `origins=KSC,BUD,VIE` and `destinations=AYT,MLA,SPU`; the older `VIE, BTS`
 * and `vie bts` spellings and a single value read the same way.
 *
 * Nothing is dropped silently: a word that is not a place is an error that names
 * it, and a list over the limit is an error, never a quietly shortened list.
 * Repeating a code is not an error - it is the same place - and is kept once.
 */

/** How many places each field takes. */
export const MAX_ORIGINS = 5;
export const MAX_DESTINATIONS = 10;

/** The word for "anywhere we can price". Equal to `ANYWHERE` in schema.ts, kept here so this file stays import-free. */
export const ANYWHERE_WORD = 'anywhere';

/**
 * The search form marks what it submits with this field, and only that submission is held to ten
 * destinations. A saved watch, the snapshot and any link someone built by hand carry the places they
 * were made with, however many: a limit on the form is not a reason to refuse a link.
 */
export const PLACE_LIMIT_FIELD = 'placeLimits';

export type PlaceField = 'origins' | 'destinations';

export const PLACE_LIMITS: Readonly<Record<PlaceField, number>> = {
  origins: MAX_ORIGINS,
  destinations: MAX_DESTINATIONS,
};

/** What the limit message calls the places of each field. */
const PLACE_NOUNS: Readonly<Record<PlaceField, string>> = {
  origins: 'departure places',
  destinations: 'destinations',
};

export function placeLimitMessage(field: PlaceField): string {
  return `You can add up to ${PLACE_LIMITS[field]} ${PLACE_NOUNS[field]}.`;
}

/** The sentence under a destination field that has nothing in it. */
export const DESTINATION_MISSING_MESSAGE =
  'Choose where to go: an airport, a city, a country, or Anywhere.';

export const ORIGIN_MISSING_MESSAGE = 'Choose where you are leaving from: an airport or a city.';

export type PlaceListResult =
  | { readonly ok: true; readonly tokens: readonly string[] }
  | {
      readonly ok: false;
      readonly reason: 'empty' | 'invalid' | 'too_many';
      readonly error: string;
      /** What could be read before the problem, for a form to keep showing. */
      readonly tokens: readonly string[];
    };

const CODE = /^[A-Za-z]{3}$/;

/**
 * Reads a place list.
 *
 * Tokens come back as upper-case airport codes, or the single word `anywhere`
 * or a region id (`europe`) for a destination field that holds one of those on
 * its own. A region or `anywhere` mixed with codes is an error: it would mean
 * "everywhere, and also this", which is not a question the search can answer.
 */
export function parsePlaceList(
  raw: string | undefined,
  field: PlaceField,
  options: { readonly limit?: number } = {},
): PlaceListResult {
  const limit = options.limit ?? PLACE_LIMITS[field];
  const text = (raw ?? '').trim();
  if (text.length === 0) {
    return {
      ok: false,
      reason: 'empty',
      tokens: [],
      error: field === 'origins' ? ORIGIN_MISSING_MESSAGE : DESTINATION_MISSING_MESSAGE,
    };
  }

  if (field === 'destinations') {
    // Whole-value words first: "north america" has a space that a split would break.
    if (text.toLowerCase() === ANYWHERE_WORD) return { ok: true, tokens: [ANYWHERE_WORD] };
    const region = parseWorldRegion(text);
    if (region) return { ok: true, tokens: [region.id] };
  }

  const words = text.split(/[\s,]+/).filter(Boolean);
  const tokens: string[] = [];

  for (const word of words) {
    if (!CODE.test(word)) {
      return {
        ok: false,
        reason: 'invalid',
        tokens,
        error: `"${word}" is not an airport. Use three-letter airport codes, such as VIE.`,
      };
    }
    const code = word.toUpperCase();
    if (!tokens.includes(code)) tokens.push(code);
  }

  if (tokens.length > limit) {
    return {
      ok: false,
      reason: 'too_many',
      tokens: tokens.slice(0, limit),
      error: placeLimitMessage(field),
    };
  }

  return { ok: true, tokens };
}

/** The value a field submits for a list: `KSC,BUD,VIE`. */
export function formatPlaceList(tokens: readonly string[]): string {
  return tokens.join(',');
}
