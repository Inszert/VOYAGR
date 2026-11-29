import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';
import type { KiwiLookup, KiwiLookupResult } from '@/providers/flights/kiwi-read-path';
import { MemoryKiwiOffersFixture } from './refresh-stale-flights.fixture';
import {
  flightRefreshEnabled,
  runRefreshStaleFlights,
  startRefreshStaleScheduler,
  type StaleFlightReadPath,
} from './refresh-stale-flights';

const logs = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('@/lib/logger', () => ({ getLogger: () => logs }));

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

type Answer = Exclude<KiwiLookupResult, { status: 'no_data' }>;

function fresh(): Answer {
  return {
    status: 'fresh',
    offers: [],
    observedAt: new Date(NOW).toISOString(),
    ageMs: 0,
    label: 'checked just now',
    source: 'mcp',
    error: null,
    liveCheckFailed: false,
    fallbackLabel: '',
  };
}

function spent(): Answer {
  return {
    ...fresh(),
    status: 'stale',
    source: 'stale-postgres',
    liveCheckFailed: true,
    error: new AppError(
      'RATE_LIMITED',
      'The daily budget for background refresh calls is used up.',
      { context: { budgetSpent: 'refresh' }, retryAfterSeconds: 3600 },
    ),
  };
}

// [origin, destination, departure date, age in hours]
type Row = [string, string, string, number];

function store(rows: Row[]) {
  return new MemoryKiwiOffersFixture(
    rows.map(([origin, destination, departureDate, age]) => ({
      origin,
      destination,
      departureDate,
      returnDate: '2026-12-20',
      adults: 1,
      currency: 'EUR',
      observedAt: hoursAgo(age),
    })),
  );
}

describe('runRefreshStaleFlights', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.values(logs).forEach((fn) => fn.mockClear());
  });

  it('refreshes stale rows oldest first, with the stored dates, and leaves fresh rows alone', async () => {
    const calls: KiwiLookup[] = [];
    const result = await runRefreshStaleFlights({
      repositories: {
        kiwiOffers: store([
          ['BUD', 'LIS', '2026-12-15', 30],
          ['VIE', 'ATH', '2026-12-16', 50],
          ['KSC', 'AYT', '2026-12-17', 2],
          ['BTS', 'ROM', '2026-12-18', 40],
        ]),
      },
      readPath: () => ({
        lookup: async (l) => {
          calls.push(l);
          return fresh();
        },
      }),
      now: () => NOW,
    });

    expect(calls.map((c) => c.origin)).toEqual(['VIE', 'BTS', 'BUD']);
    expect(calls[0]).toMatchObject({ departureDate: '2026-12-16', returnDate: '2026-12-20' });
    expect(result).toMatchObject({ stale: 3, attempted: 3, refreshed: 3, stopped: 'done' });
  });

  it('skips rows that are not home routes and trips that have already left', async () => {
    const lookup = vi.fn();
    const result = await runRefreshStaleFlights({
      repositories: {
        kiwiOffers: store([
          ['LIS', 'MLA', '2026-12-15', 40],
          ['BUD', 'LIS', '2026-11-20', 40],
        ]),
      },
      readPath: () => ({ lookup }) as StaleFlightReadPath,
      now: () => NOW,
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(result.stopped).toBe('empty');
  });

  it('does one lookup per row, and stops at the budget with one log line naming the limiter', async () => {
    const warn = logs.warn;
    let n = 0;
    const calls: KiwiLookup[] = [];
    const result = await runRefreshStaleFlights({
      repositories: {
        kiwiOffers: store([
          ['BUD', 'LIS', '2026-12-15', 60],
          ['VIE', 'ATH', '2026-12-16', 50],
          ['KSC', 'AYT', '2026-12-17', 40],
          ['BTS', 'ROM', '2026-12-18', 30],
        ]),
      },
      readPath: () => ({
        lookup: async (l) => {
          calls.push(l);
          n += 1;
          return n <= 2 ? fresh() : spent();
        },
      }),
      now: () => NOW,
    });

    expect(calls).toHaveLength(3);
    expect(result).toMatchObject({ attempted: 3, refreshed: 2, stopped: 'budget' });
    expect(warn).toHaveBeenCalledTimes(1);
    const [fields, message] = warn.mock.calls[0] as unknown as [Record<string, unknown>, string];
    expect(fields).toMatchObject({
      limiter: 'mcp.refresh',
      callsUsed: 2,
      resetInSeconds: 3600,
      resetAt: new Date(NOW + 3_600_000).toISOString(),
    });
    expect(message).toContain('mcp.refresh');
  });

  it('stops when the run time limit is reached', async () => {
    let clock = NOW;
    const calls: KiwiLookup[] = [];
    const result = await runRefreshStaleFlights({
      repositories: {
        kiwiOffers: store([
          ['BUD', 'LIS', '2026-12-15', 60],
          ['VIE', 'ATH', '2026-12-16', 50],
          ['KSC', 'AYT', '2026-12-17', 40],
        ]),
      },
      timeLimitMs: 20 * 60_000,
      now: () => clock,
      readPath: () => ({
        lookup: async (l) => {
          calls.push(l);
          clock += 11 * 60_000;
          return fresh();
        },
      }),
    });
    expect(calls).toHaveLength(2);
    expect(result.stopped).toBe('time-limit');
  });

  it('keeps going after the first batch when new stale rows exist', async () => {
    let clock = NOW;
    const calls: KiwiLookup[] = [];
    const kiwi = store([['BUD', 'LIS', '2026-12-15', 30]]);
    const base = kiwi.listObservedBefore.bind(kiwi);
    let listings = 0;
    kiwi.listObservedBefore = async (cutoff: string) => {
      listings += 1;
      // The second listing finds a row that turned stale while the first batch ran.
      if (listings >= 2) {
        const extra = store([['VIE', 'ATH', '2026-12-16', 26]]);
        return [...(await base(cutoff)), ...(await extra.listObservedBefore(cutoff))];
      }
      return base(cutoff);
    };
    const result = await runRefreshStaleFlights({
      repositories: { kiwiOffers: kiwi },
      now: () => clock,
      readPath: () => ({
        lookup: async (l) => {
          calls.push(l);
          clock += 60_000;
          return fresh();
        },
      }),
    });
    expect(calls.map((c) => c.origin)).toEqual(['BUD', 'VIE']);
    expect(listings).toBe(3);
    expect(result).toMatchObject({ stale: 2, attempted: 2, refreshed: 2, stopped: 'done' });
  });

  it('stops at the budget in a later batch, with one warning', async () => {
    const kiwi = store([['BUD', 'LIS', '2026-12-15', 30]]);
    const base = kiwi.listObservedBefore.bind(kiwi);
    let listings = 0;
    kiwi.listObservedBefore = async (cutoff: string) => {
      listings += 1;
      if (listings >= 2) {
        const extra = store([
          ['VIE', 'ATH', '2026-12-16', 28],
          ['KSC', 'AYT', '2026-12-17', 27],
        ]);
        return [...(await base(cutoff)), ...(await extra.listObservedBefore(cutoff))];
      }
      return base(cutoff);
    };
    let n = 0;
    const result = await runRefreshStaleFlights({
      repositories: { kiwiOffers: kiwi },
      now: () => NOW,
      readPath: () => ({
        lookup: async () => {
          n += 1;
          return n === 1 ? fresh() : spent();
        },
      }),
    });
    expect(n).toBe(2);
    expect(result).toMatchObject({ attempted: 2, stopped: 'budget' });
    expect(logs.warn).toHaveBeenCalledTimes(1);
  });

  it('stops at the time limit between batches', async () => {
    let clock = NOW;
    const kiwi = store([['BUD', 'LIS', '2026-12-15', 30]]);
    const base = kiwi.listObservedBefore.bind(kiwi);
    let listings = 0;
    kiwi.listObservedBefore = async (cutoff: string) => {
      listings += 1;
      if (listings >= 2) {
        const extra = store([['VIE', 'ATH', '2026-12-16', 28]]);
        return [...(await base(cutoff)), ...(await extra.listObservedBefore(cutoff))];
      }
      return base(cutoff);
    };
    const calls: KiwiLookup[] = [];
    const result = await runRefreshStaleFlights({
      repositories: { kiwiOffers: kiwi },
      timeLimitMs: 20 * 60_000,
      now: () => clock,
      readPath: () => ({
        lookup: async (l) => {
          calls.push(l);
          clock += 25 * 60_000;
          return fresh();
        },
      }),
    });
    expect(calls).toHaveLength(1);
    expect(result.stopped).toBe('time-limit');
  });

  it('logs once and builds no read path when nothing is stale', async () => {
    const info = logs.info;
    const readPath = vi.fn();
    const result = await runRefreshStaleFlights({
      repositories: { kiwiOffers: store([['BUD', 'LIS', '2026-12-15', 3]]) },
      readPath,
      now: () => NOW,
    });
    expect(result.stopped).toBe('empty');
    expect(readPath).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
  });
});

describe('flightRefreshEnabled', () => {
  it('is off in production and under test unless set, on in development', () => {
    expect(flightRefreshEnabled(undefined, 'production')).toBe(false);
    expect(flightRefreshEnabled(undefined, 'test')).toBe(false);
    expect(flightRefreshEnabled(undefined, 'development')).toBe(true);
    expect(flightRefreshEnabled(true, 'production')).toBe(true);
    expect(flightRefreshEnabled(false, 'development')).toBe(false);
  });
});

describe('startRefreshStaleScheduler', () => {
  afterEach(() => vi.useRealTimers());

  it('enqueues one deduped run per window after a jittered start', async () => {
    vi.useFakeTimers();
    const enqueue = vi.fn().mockResolvedValue(undefined);
    const scheduler = startRefreshStaleScheduler(
      { enqueue },
      { everyHours: 6, now: () => NOW, random: () => 0.5 },
    );
    expect(enqueue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0.05 * 6 * 3_600_000);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const [name, , options] = enqueue.mock.calls[0] as [string, unknown, { dedupeKey: string }];
    expect(name).toBe('flights.refresh-stale');
    expect(options.dedupeKey).toContain('flights.refresh-stale:');
    scheduler.stop();
  });
});
