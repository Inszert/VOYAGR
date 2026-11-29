import { describe, expect, it } from 'vitest';
import { money } from '@/core/money';
import {
  countryNameOf,
  countryOfAirport,
  countryPricesFromOffers,
  representativeAirports,
} from './country-prices';

describe('country prices from the airport catalogue', () => {
  it('reads the country of an airport and never invents one', () => {
    expect(countryOfAirport('AYT')).toBe('TR');
    expect(countryOfAirport('ZZZ')).toBeNull();
    expect(countryNameOf('TR')).toBeTruthy();
  });

  it('groups real airport codes into countries, cheapest first', () => {
    const rows = countryPricesFromOffers([
      { destination: 'AYT', total: money(30000, 'EUR'), stops: 0 },
      { destination: 'IST', total: money(21000, 'EUR'), stops: 1 },
      { destination: 'LIS', total: money(25000, 'EUR'), stops: 0 },
    ]);
    expect(rows.map((r) => [r.country, r.cheapest.destination])).toEqual([
      ['TR', 'IST'],
      ['PT', 'LIS'],
    ]);
  });

  it('picks one airport per country, skips covered ones, and is stable', () => {
    const a = representativeAirports(new Set(['TR']), 25);
    expect(representativeAirports(new Set(['TR']), 25)).toEqual(a);
    expect(a).toHaveLength(25);
    const countries = a.map((code) => countryOfAirport(code));
    expect(new Set(countries).size).toBe(25);
    expect(countries).not.toContain('TR');
  });
});
