import { resolveAirport } from '@/providers/reference/airports';
import { normaliseText } from './airport-search';

/**
 * Cities served by more than one airport, so a search for the city can mean all of them.
 *
 * The rule: a city is listed here only when travellers think of the airports as
 * one place ("London", not "Heathrow or Gatwick"). It is a plain, explicit table,
 * not derived from the dataset's city field, because that field is the airport's
 * municipality ("Pendik, Istanbul", "London, Essex") and groups wrongly. Every
 * other city is a single airport and needs no entry. Budapest has one airport
 * (BUD) and is deliberately absent. A code the catalogue does not know is dropped
 * at read time, so a stale entry cannot invent an airport.
 */
export const MULTI_AIRPORT_CITIES: Readonly<Record<string, readonly string[]>> = {
  London: ['LHR', 'LGW', 'STN', 'LTN', 'LCY', 'SEN'],
  Paris: ['CDG', 'ORY', 'BVA'],
  Istanbul: ['IST', 'SAW'],
  Moscow: ['SVO', 'DME', 'VKO', 'ZIA'],
  Rome: ['FCO', 'CIA'],
  Milan: ['MXP', 'LIN', 'BGY'],
  'New York': ['JFK', 'LGA', 'EWR'],
  Tokyo: ['HND', 'NRT'],
  Berlin: ['BER'],
  Stockholm: ['ARN', 'BMA', 'NYO'],
  Washington: ['DCA', 'IAD', 'BWI'],
  Chicago: ['ORD', 'MDW'],
  Bucharest: ['OTP', 'BBU'],
};

/** The cities with a group, in table order. */
export function multiAirportCities(): string[] {
  return Object.keys(MULTI_AIRPORT_CITIES);
}

/** Airport codes of a city, by name (accents and case ignored), or `null` if it is not grouped. */
export function airportsOfCity(city: string): string[] | null {
  const wanted = normaliseText(city);
  const key = Object.keys(MULTI_AIRPORT_CITIES).find((name) => normaliseText(name) === wanted);
  if (!key) return null;
  return (MULTI_AIRPORT_CITIES[key] ?? []).filter((code) => resolveAirport(code) !== null);
}

/** The city group an airport belongs to, or `null` for a single-airport city. */
export function cityOfAirport(code: string): string | null {
  const upper = code.toUpperCase();
  return (
    Object.keys(MULTI_AIRPORT_CITIES).find((city) => MULTI_AIRPORT_CITIES[city]?.includes(upper)) ??
    null
  );
}

/**
 * A search term turned into airport codes: a grouped city expands to all its
 * airports, anything else is returned as typed, upper-cased, for the caller to
 * resolve. "London" becomes LHR, LGW, STN, LTN, LCY, SEN.
 */
export function expandCity(term: string): string[] {
  return airportsOfCity(term) ?? [term.trim().toUpperCase()];
}
