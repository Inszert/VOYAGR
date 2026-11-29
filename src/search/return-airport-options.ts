import { allAirports } from '@/providers/reference/airports';

/**
 * The airports a visitor may choose to fly back from, for the row control "Return from somewhere
 * else": the catalogue's large airports plus every code the page already names. Display only; it is
 * one list for the whole page, not one per row.
 */
export interface AirportOption {
  readonly value: string;
  readonly label: string;
}

export function returnAirportOptions(extra: readonly string[] = []): AirportOption[] {
  const wanted = new Set(extra.map((code) => code.toUpperCase()));
  return allAirports()
    .filter((airport) => airport.size === 'large' || wanted.has(airport.code))
    .map((airport) => ({
      value: airport.code,
      label: `${airport.municipality ?? airport.name} (${airport.code})`,
    }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}
