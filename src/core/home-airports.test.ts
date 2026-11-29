import { describe, expect, it } from 'vitest';
import { HOME_AIRPORTS, isHomeAirport, isHomeRoute } from './home-airports';

describe('home airports', () => {
  it('names the six', () => {
    expect(HOME_AIRPORTS.map((a) => a.code)).toEqual(['KSC', 'BUD', 'BTS', 'VIE', 'KRK', 'TAT']);
  });
  it('is a home route when either end is home, in any case', () => {
    expect(isHomeRoute('KRK', 'AYT')).toBe(true);
    expect(isHomeRoute('ayt', 'bud')).toBe(true);
    expect(isHomeRoute('KSC', 'VIE')).toBe(true);
  });
  it('is not a home route when neither end is home', () => {
    expect(isHomeRoute('LIS', 'MLA')).toBe(false);
    expect(isHomeAirport('')).toBe(false);
  });
});
