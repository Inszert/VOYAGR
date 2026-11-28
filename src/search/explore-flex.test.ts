import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCacheStore } from '@/cache/memory';
import { money } from '@/core/money';
import type { FlightOffer } from '@/core/trip/types';
import { createLimiterPool } from '@/lib/concurrency';
import { ok } from '@/lib/result';
import type { FlightProvider, FlightSearchQuery } from '@/providers/types';
import { loadMonthDayPrices } from './day-prices';
import { loadFlexDates } from './flex-dates';
import { EXPLORE_FLEX_BUDGET_MS, loadExploreFlex, MONTH_PRICES_NOTE } from './explore-flex';

const NOW = Date.parse('2026-11-14T12:00:00.000Z');

function vendor() {
  const calls: FlightSearchQuery[] = [];
  const provider = {
    metadata: {
      id: 'fake',
      kind: 'flights',
      displayName: 'Fake',
      isMock: false,
      answersByMonth: true,
      rateLimitPerMinute: 600,
    },
    async searchFlights(query: FlightSearchQuery) {
      calls.push(query);
      const month = query.departureDate.slice(0, 7);
      const items = [7, 8, 10, 11].map((day) => {
        const date = `${month}-${String(day).padStart(2, '0')}`;
        return {
          id: date,
          providerId: 'fake',
          outbound: { segments: [{ departsAt: `${date}T08:00` }] },
          inbound: {
            segments: [{ departsAt: `${month}-${String(day + 5).padStart(2, '0')}T18:00` }],
          },
          price: money(30000, 'EUR'),
          observedAt: '2026-11-14T11:55:00.000Z',
          expiresAt: null,
        } as unknown as FlightOffer;
      });
      return ok({ items, nextCursor: null });
    },
  } as unknown as FlightProvider;
  return { provider, calls };
}

const query = {
  origin: 'VIE',
  destination: 'AYT',
  departureDate: '2026-12-10',
  returnDate: '2026-12-15',
  currency: 'EUR',
  windowDays: 3,
};

describe('the Explore month strip', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('returns within its budget with one honest line when the calendar never answers', async () => {
    let settled = false;
    const pending = loadExploreFlex(() => new Promise(() => {})).then((value) => {
      settled = true;
      return value;
    });

    await vi.advanceTimersByTimeAsync(EXPLORE_FLEX_BUDGET_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const result = await pending;

    expect(settled).toBe(true);
    expect(result).toEqual({ flex: null, note: MONTH_PRICES_NOTE });
  });

  it('says nothing when there is no strip to load', async () => {
    expect(await loadExploreFlex(null)).toEqual({ flex: null, note: null });
  });

  it('makes zero provider calls when the month is stored, and shows no line', async () => {
    const { provider, calls } = vendor();
    const store = new MemoryCacheStore({ now: () => NOW });
    const deps = { flights: provider, store, pool: createLimiterPool(2), now: () => NOW };

    // The background refresh path stores the month once.
    await loadMonthDayPrices(
      {
        origin: 'VIE',
        destinations: ['AYT'],
        month: '2026-12',
        currency: 'EUR',
        minNights: 5,
        maxNights: 5,
      },
      deps,
    );
    const made = calls.length;

    const result = await loadExploreFlex(() => loadFlexDates(query, { ...deps, storedOnly: true }));

    expect(calls.length).toBe(made);
    expect(result.flex?.options.some((option) => option.price !== null)).toBe(true);
    expect(result.note).toBeNull();
  });

  it('makes zero provider calls when nothing is stored, and shows exactly one line', async () => {
    const { provider, calls } = vendor();
    const store = new MemoryCacheStore({ now: () => NOW });
    const deps = { flights: provider, store, pool: createLimiterPool(2), now: () => NOW };

    const result = await loadExploreFlex(() =>
      loadFlexDates(
        { ...query, departureDate: '2026-12-30', returnDate: '2027-01-04' },
        { ...deps, storedOnly: true },
      ),
    );

    expect(calls).toHaveLength(0);
    expect(result.note).toBe(MONTH_PRICES_NOTE);
  });
});
