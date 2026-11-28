import { distanceKm } from '@/discovery/geo';
import { allAirports, type AirportReference } from '@/providers/reference/airports';

/** One airport near another, with how far in a straight line. */
export interface NearbyAirport {
  readonly code: string;
  /** The airport's own name. */
  readonly name: string;
  readonly city: string | null;
  readonly country: string | null;
  /** Great-circle distance, whole kilometres. Not a drive, and never said to be. */
  readonly km: number;
}

/**
 * The airports nearest to one airport, nearest first, from the full catalogue.
 *
 * Pure haversine over the catalogue's coordinates (`distanceKm`). The airport
 * itself is never in its own list. `null` for a code the catalogue does not
 * know - there is no guessed position. Ties break by code so the order is
 * stable. Nothing here implies a price: a nearby airport is a place to look.
 *
 * `catalogue` defaults to every airport; tests pass a small one.
 */
export function nearbyAirports(
  code: string,
  options: {
    readonly limit?: number;
    readonly withinKm?: number;
    readonly catalogue?: readonly AirportReference[];
  } = {},
): NearbyAirport[] | null {
  const { limit = 5, withinKm = Infinity, catalogue = allAirports() } = options;
  const origin = catalogue.find((airport) => airport.code === code.toUpperCase());
  if (!origin) return null;

  return catalogue
    .filter((airport) => airport.code !== origin.code)
    .map((airport) => ({
      code: airport.code,
      name: airport.name,
      city: airport.municipality,
      country: airport.countryName,
      km: distanceKm(origin.position, airport.position),
    }))
    .filter((airport) => airport.km <= withinKm)
    .sort((a, b) => a.km - b.km || a.code.localeCompare(b.code))
    .slice(0, limit);
}
