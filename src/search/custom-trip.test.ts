import { describe, expect, it } from 'vitest';
import { money } from '@/core/money';
import { priceCustomTrip } from './custom-trip';

const leg = (from: string, to: string, date: string) => ({ from, to, date });
const trip = {
  legs: [
    leg('BUD', 'JFK', '2027-03-01'),
    leg('JFK', 'GRU', '2027-03-08'),
    leg('GRU', 'KSC', '2027-03-15'),
  ],
};

describe('priceCustomTrip', () => {
  it('sums stored leg prices in integer minor units', async () => {
    const prices: Record<string, number> = { BUD: 31999, JFK: 40001, GRU: 55050 };
    const result = await priceCustomTrip(trip, {
      currency: 'EUR',
      stored: async (l) => money(prices[l.from]!, 'EUR'),
      live: async () => {
        throw new Error('should not be called');
      },
    });
    expect(result.complete).toBe(true);
    expect(result.total).toEqual(money(127050, 'EUR'));
    expect(result.legs.map((l) => l.source)).toEqual(['stored', 'stored', 'stored']);
  });

  it('falls back to a live lookup for a leg with no stored price', async () => {
    const result = await priceCustomTrip(trip, {
      currency: 'EUR',
      stored: async (l) => (l.from === 'JFK' ? null : money(10000, 'EUR')),
      live: async () => money(5, 'EUR'),
    });
    expect(result.total).toEqual(money(20005, 'EUR'));
    expect(result.legs[1]?.source).toBe('live');
  });

  it('names the leg that has no price and gives no total', async () => {
    const result = await priceCustomTrip(trip, {
      currency: 'EUR',
      stored: async (l) => (l.from === 'JFK' ? null : money(10000, 'EUR')),
      live: async () => null,
    });
    expect(result.complete).toBe(false);
    expect(result.total).toBeNull();
    if (!result.complete) expect(result.missing).toEqual(['JFK to GRU']);
  });

  it('treats a price in another currency as missing, never adds it', async () => {
    const result = await priceCustomTrip(trip, {
      currency: 'EUR',
      stored: async (l) => money(10000, l.from === 'GRU' ? 'USD' : 'EUR'),
      live: async () => null,
    });
    expect(result.complete).toBe(false);
    if (!result.complete) expect(result.missing).toEqual(['GRU to KSC']);
  });

  it('stops live lookups at the cap and says so', async () => {
    let calls = 0;
    const result = await priceCustomTrip(trip, {
      currency: 'EUR',
      maxLiveCalls: 1,
      stored: async () => null,
      live: async () => {
        calls += 1;
        return money(100, 'EUR');
      },
    });
    expect(calls).toBe(1);
    expect(result.complete).toBe(false);
    if (!result.complete) expect(result.missing).toEqual(['JFK to GRU', 'GRU to KSC']);
  });

  it('never exceeds six live calls even when asked for more', async () => {
    let calls = 0;
    const legs = Array.from({ length: 8 }, () => leg('BUD', 'JFK', '2027-03-01'));
    await priceCustomTrip(
      { legs },
      {
        currency: 'EUR',
        maxLiveCalls: 20,
        stored: async () => null,
        live: async () => {
          calls += 1;
          return null;
        },
      },
    );
    expect(calls).toBe(6);
  });
});
