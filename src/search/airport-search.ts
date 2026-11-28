import type { AirportSuggestion } from './destination-names';

/**
 * Searching the airport catalogue by what a person types.
 *
 * Pure: no clock, no network, no randomness, and no catalogue of its own. It is
 * handed the airports to search, so the same function serves the From and To
 * fields (the full generated catalogue) and a test (a handful of rows).
 *
 * What matches, in this order of rank:
 *  0. the exact IATA code ("KSC");
 *  1. a code prefix, for a short needle only ("BU" is nearly always a code);
 *  2. the start of the city name or of one of its other names ("Kos" - Kosice);
 *  3. the start of any word of the city;
 *  4. the start of any word of the airport's own name;
 *  5. the start of any word of the country name;
 *  6. the needle anywhere inside the city or airport name (three letters or more).
 *
 * Diacritics never matter: both sides are decomposed (NFD) and the combining
 * marks dropped, so "Kosice" finds Kosice with a caron and "Zurich" finds
 * Zurich with an umlaut. Letters that do not decompose (o-slash, l-stroke,
 * d-stroke, sharp s, ae) are folded by a small table instead.
 */

/** The fields a search needs. `AirportSuggestion` satisfies it. */
export type SearchableAirport = Pick<AirportSuggestion, 'code' | 'name' | 'country' | 'detail'>;

const NON_DECOMPOSING: Readonly<Record<string, string>> = {
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ı: 'i',
  þ: 'th',
};

/** Lower case, no accents: the one spelling both the needle and the haystack are reduced to. */
export function normaliseText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[øłđðßæœıþ]/g, (ch) => NON_DECOMPOSING[ch] ?? ch)
    .trim();
}

/**
 * The name a place is called locally when the catalogue (English) does not
 * match it: "Wien" for Vienna. Keyed by IATA code. Deliberately short - names
 * a traveller would type, not a gazetteer.
 */
export const LOCAL_CITY_NAMES: Readonly<Record<string, readonly string[]>> = {
  VIE: ['Wien'],
  MUC: ['München'],
  CGN: ['Köln'],
  PRG: ['Praha'],
  FCO: ['Roma'],
  CIA: ['Roma'],
  VCE: ['Venezia'],
  FLR: ['Firenze'],
  NAP: ['Napoli'],
  MXP: ['Milano'],
  LIN: ['Milano'],
  BGY: ['Milano'],
  TRN: ['Torino'],
  LIS: ['Lisboa'],
  CPH: ['København'],
  WAW: ['Warszawa'],
  OTP: ['București', 'Bucuresti'],
  BEG: ['Beograd'],
  SVO: ['Moskva'],
  DME: ['Moskva'],
  VKO: ['Moskva'],
  KBP: ['Kyiv', 'Kiev'],
  BRU: ['Bruxelles', 'Brussel'],
  GVA: ['Genève', 'Genf'],
  BTS: ['Pressburg'],
  KSC: ['Kassa'],
};

interface Prepared {
  readonly code: string;
  readonly cities: readonly string[];
  readonly name: string;
  readonly country: string;
}

const WORD_BREAK = /[\s/,.()'’-]+/;

function prepare(airport: SearchableAirport): Prepared {
  const cities = [airport.name, ...(LOCAL_CITY_NAMES[airport.code] ?? [])].map(normaliseText);
  return {
    code: airport.code.toLowerCase(),
    cities,
    name: normaliseText(airport.detail ?? ''),
    country: normaliseText(airport.country),
  };
}

function startsAWord(text: string, needle: string): boolean {
  return text.split(WORD_BREAK).some((word) => word.startsWith(needle));
}

/** 0 is best; `null` is no match. */
function rank(item: Prepared, needle: string): number | null {
  if (item.code === needle) return 0;
  if (needle.length <= 3 && item.code.startsWith(needle)) return 1;
  if (item.cities.some((city) => city.startsWith(needle))) return 2;
  if (item.cities.some((city) => startsAWord(city, needle))) return 3;
  if (startsAWord(item.name, needle)) return 4;
  if (startsAWord(item.country, needle)) return 5;
  if (
    needle.length >= 3 &&
    (item.cities.some((c) => c.includes(needle)) || item.name.includes(needle))
  ) {
    return 6;
  }
  return null;
}

/**
 * The airports a typed term finds, best match first.
 *
 * Inside one rank the order is the catalogue's own (stable), so a suggestion
 * list does not shuffle between two renders. An empty term finds nothing.
 */
export function searchAirports<T extends SearchableAirport>(
  airports: readonly T[],
  term: string,
  limit = 8,
): T[] {
  const needle = normaliseText(term);
  if (needle.length === 0) return [];

  const ranked: { airport: T; rank: number; index: number }[] = [];
  airports.forEach((airport, index) => {
    const r = rank(prepare(airport), needle);
    if (r !== null) ranked.push({ airport, rank: r, index });
  });

  return ranked
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.airport);
}
