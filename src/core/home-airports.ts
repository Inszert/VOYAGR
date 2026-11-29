/**
 * The six home airports. Only flight data that starts or ends at one of them is stored; any other
 * route is answered for the visit and never persisted. Pure data and one predicate.
 */
export interface HomeAirport {
  readonly code: string;
  readonly name: string;
}

export const HOME_AIRPORTS: readonly HomeAirport[] = [
  { code: 'KSC', name: 'Kosice' },
  { code: 'BUD', name: 'Budapest' },
  { code: 'BTS', name: 'Bratislava' },
  { code: 'VIE', name: 'Vienna' },
  { code: 'KRK', name: 'Krakow' },
  { code: 'TAT', name: 'Poprad' },
];

const CODES: ReadonlySet<string> = new Set(HOME_AIRPORTS.map((a) => a.code));

export function isHomeAirport(code: string): boolean {
  return CODES.has(code.trim().toUpperCase());
}

/** True when the route starts or ends at a home airport. */
export function isHomeRoute(origin: string, destination: string): boolean {
  return isHomeAirport(origin) || isHomeAirport(destination);
}
