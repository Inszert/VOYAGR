import { describe, expect, it } from 'vitest';
import { money } from '@/core/money';
import { cheapestByCountry, type CountryPriceOffer } from './country-prices';

const COUNTRY: Record<string, string> = {
  AYT: 'TR',
  IST: 'TR',
  LIS: 'PT',
  OPO: 'PT',
  ATH: 'GR',
};
const countryOf = (code: string): string | null => COUNTRY[code] ?? null;

const offer = (destination: string, amount: number, stops = 0, currency = 'EUR') => ({
  destination,
  total: money(amount, currency),
  stops,
});

describe('cheapestByCountry', () => {
  it('keeps the cheapest airport per country and orders countries by that price', () => {
    const rows = cheapestByCountry(
      [offer('AYT', 30000), offer('IST', 21000), offer('LIS', 25000), offer('ATH', 24000)],
      countryOf,
    );
    expect(rows.map((r) => [r.country, r.cheapest.destination, r.cheapest.total.amount])).toEqual([
      ['TR', 'IST', 21000],
      ['GR', 'ATH', 24000],
      ['PT', 'LIS', 25000],
    ]);
    expect(rows[0]!.airports).toBe(2);
  });

  it('breaks a price tie by fewer stops, then airport code, then country', () => {
    const rows = cheapestByCountry(
      [offer('OPO', 20000, 2), offer('LIS', 20000, 1), offer('ATH', 20000, 1)],
      countryOf,
    );
    expect(rows.map((r) => r.country)).toEqual(['GR', 'PT']);
    expect(rows[1]!.cheapest.destination).toBe('LIS');
  });

  it('drops trips over 3 stops and airports with no known country', () => {
    const rows = cheapestByCountry(
      [offer('AYT', 10000, 4), offer('IST', 15000, 3), offer('XXX', 100)],
      countryOf,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.cheapest.destination).toBe('IST');
  });

  it('never mixes currencies and ignores non-integer amounts', () => {
    const rows = cheapestByCountry(
      [
        offer('AYT', 50, 0, 'EUR'),
        offer('IST', 100, 0, 'CZK'),
        offer('LIS', 50000, 0, 'EUR'),
        { destination: 'ATH', total: { amount: 12.5, currency: 'EUR' }, stops: 0 },
      ],
      countryOf,
    );
    // Turkey keeps the alphabetically first currency; the 50 EUR is never compared with 100 CZK.
    expect(rows.map((r) => [r.country, r.cheapest.total])).toEqual([
      ['TR', money(100, 'CZK')],
      ['PT', money(50000, 'EUR')],
    ]);
  });

  it('is the same for any input order and does not change its input', () => {
    const input: CountryPriceOffer[] = [offer('AYT', 3), offer('LIS', 3), offer('ATH', 3, 1)];
    const copy = [...input];
    const a = cheapestByCountry(input, countryOf);
    const b = cheapestByCountry([...input].reverse(), countryOf);
    expect(b).toEqual(a);
    expect(input).toEqual(copy);
  });
});
