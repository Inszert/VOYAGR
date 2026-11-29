import type { AirportSuggestion } from './destination-names';
import { normaliseText, searchAirports } from './airport-search';
import { airportsOfCity, multiAirportCities } from './airport-cities';
import { ANYWHERE_WORD, type PlaceField } from './place-list';
import { WORLD_REGIONS } from './world-region-list';

/**
 * What a visitor can pick in a From or To field.
 *
 * Pure, and handed the airports to search. A pick is one of:
 *  - an airport ("KSC");
 *  - a city served by several airports ("London": all six), which becomes one
 *    chip per airport so each can be removed on its own;
 *  - a country ("Hungary"), the same, its airports that can be priced first;
 *  - for To only: a region ("Europe") or "Anywhere", each one chip on its own.
 *
 * Every option carries the airport codes it stands for, so the field never has
 * to know which kind it added.
 */

export type PlaceOption =
  | {
      readonly kind: 'airport';
      readonly key: string;
      readonly label: string;
      readonly codes: readonly string[];
      readonly detail: string;
    }
  | {
      readonly kind: 'city';
      readonly key: string;
      readonly label: string;
      readonly codes: readonly string[];
      readonly detail: string;
    }
  | {
      readonly kind: 'country';
      readonly key: string;
      readonly label: string;
      readonly codes: readonly string[];
      readonly detail: string;
    }
  | {
      readonly kind: 'region';
      readonly key: string;
      readonly label: string;
      readonly codes: readonly string[];
      readonly detail: string;
      readonly word: string;
    }
  | {
      readonly kind: 'anywhere';
      readonly key: string;
      readonly label: string;
      readonly codes: readonly string[];
      readonly detail: string;
      readonly word: string;
    };

/** The most airports one country pick stands for; a bigger country is capped by the field's own limit anyway. */
const COUNTRY_CAP = 12;

function startsWithWord(text: string, needle: string): boolean {
  return normaliseText(text)
    .split(/[\s-]+/)
    .some((word) => word.startsWith(needle));
}

export function searchPlaces(
  airports: readonly AirportSuggestion[],
  term: string,
  field: PlaceField,
  limit = 8,
): PlaceOption[] {
  const needle = normaliseText(term);
  if (needle.length === 0) return [];

  const known = new Set(airports.map((airport) => airport.code));
  const options: PlaceOption[] = [];

  if (field === 'destinations') {
    if (needle.length >= 2 && ANYWHERE_WORD.startsWith(needle)) {
      options.push({
        kind: 'anywhere',
        key: 'anywhere',
        label: 'Anywhere',
        codes: [],
        detail: 'Every place we can price',
        word: ANYWHERE_WORD,
      });
    }
    if (needle.length >= 3) {
      for (const region of WORLD_REGIONS) {
        if (startsWithWord(region.label, needle)) {
          options.push({
            kind: 'region',
            key: `region-${region.id}`,
            label: region.label,
            codes: [],
            detail: 'Region',
            word: region.id,
          });
        }
      }
    }
  }

  if (needle.length >= 3) {
    for (const city of multiAirportCities()) {
      if (!normaliseText(city).startsWith(needle)) continue;
      const codes = (airportsOfCity(city) ?? []).filter((code) => known.has(code));
      if (codes.length >= 2) {
        options.push({
          kind: 'city',
          key: `city-${city}`,
          label: `${city} (all airports)`,
          codes,
          detail: codes.join(', '),
        });
      }
    }

    const byCountry = new Map<string, AirportSuggestion[]>();
    for (const airport of airports) {
      if (!normaliseText(airport.country).startsWith(needle)) continue;
      const list = byCountry.get(airport.country) ?? [];
      list.push(airport);
      byCountry.set(airport.country, list);
    }
    for (const [country, list] of byCountry) {
      if (list.length < 2) continue;
      const ordered = [...list.filter((a) => a.priceable), ...list.filter((a) => !a.priceable)];
      const codes = ordered.slice(0, COUNTRY_CAP).map((airport) => airport.code);
      options.push({
        kind: 'country',
        key: `country-${country}`,
        label: `${country} (airports)`,
        codes,
        detail: `${codes.slice(0, 4).join(', ')}${codes.length > 4 ? ', ...' : ''}`,
      });
    }
  }

  for (const airport of searchAirports(airports, term, limit)) {
    options.push({
      kind: 'airport',
      key: airport.code,
      label: airport.name,
      codes: [airport.code],
      detail:
        airport.detail && airport.detail !== airport.name
          ? `${airport.detail} - ${airport.country}`
          : airport.country,
    });
  }

  // A whole airport code is the most specific thing that can be typed, so it comes first: Enter
  // on "VIE" is Vienna, not the country whose name happens to start with those letters.
  const code = needle.toUpperCase();
  const exact = options.findIndex((o) => o.kind === 'airport' && o.codes[0] === code);
  if (/^[A-Z]{3}$/.test(code) && exact > 0) {
    const [match] = options.splice(exact, 1);
    if (match) options.unshift(match);
  }

  return options.slice(0, limit);
}
