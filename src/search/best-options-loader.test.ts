import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { MemoryCacheStore } from '@/cache/memory';
import { createMemoryRepositories } from '@/db/memory';
import { createLimiter } from '@/lib/concurrency';
import { AppError } from '@/lib/errors';
import { err, ok } from '@/lib/result';
import type { McpClient } from '@/providers/mcp/client';
import { mapReturnItinerary, parseSearchFlight } from '@/providers/flights/kiwi-mcp';
import type { FlightOffer } from '@/core/trip/types';
import {
  BEST_OPTIONS_MAX_LIVE_CALLS,
  destinationKey,
  loadBestOptions,
  storeRealPairs,
  type BestOptionsDeps,
  type BestOptionsRequest,
} from './best-options-loader';

const FIXTURE = readFileSync(
  fileURLToPath(
    new URL('../providers/mcp/fixtures/kiwi-search-flight-vie-ayt-return.raw.txt', import.meta.url),
  ),
  'utf8',
);

const REQUEST: BestOptionsRequest = {
  origins: ['KSC', 'BUD', 'VIE'],
  destinations: ['AYT', 'MLA', 'SPU'],
  earliestDeparture: '2026-12-05',
  latestReturn: '2027-02-18',
  minNights: 4,
  maxNights: 14,
  passengers: 2,
  currency: 'EUR',
};

function setup(overrides: Partial<BestOptionsDeps> = {}, text: string = FIXTURE) {
  const callTool = vi.fn(async (_name: string, _args: Record<string, unknown>) => ok({ text }));
  const client = { callTool, close: async () => undefined } as unknown as McpClient;
  const deps: BestOptionsDeps = {
    client,
    cache: new MemoryCacheStore(),
    repository: createMemoryRepositories().kiwiOffers,
    limiter: createLimiter(2),
    ...overrides,
  };
  return { callTool, deps };
}

describe('loadBestOptions', () => {
  it('makes one call per origin, each with a comma list of destinations and one_for_city', async () => {
    const { callTool, deps } = setup();

    await loadBestOptions(REQUEST, deps);

    expect(callTool).toHaveBeenCalledTimes(3);
    const args = callTool.mock.calls.map((call) => call[1]);
    expect(args.map((a) => a.flyFrom).sort()).toEqual(['BUD', 'KSC', 'VIE']);
    for (const a of args) {
      expect(a.flyTo).toBe('AYT,MLA,SPU');
      expect(a.one_for_city).toBe(true);
      // Up to 3 connections, never Kiwi's own default.
      expect(a.max_sector_stopovers).toBe(3);
      expect(a.nights_in_dst_from).toBe(4);
      expect(a.nights_in_dst_to).toBe(14);
      expect(a.adults).toBe(2);
      // Never a comma list of origins: that would mix airports within one trip.
      expect(String(a.flyFrom)).not.toContain(',');
    }
  });

  it('holds the page-view cap and says how many combinations wait', async () => {
    const { callTool, deps } = setup({ maxLiveCalls: 2 });
    const five: BestOptionsRequest = { ...REQUEST, origins: ['KSC', 'BUD', 'VIE', 'BTS', 'TAT'] };

    const result = await loadBestOptions(five, deps);

    expect(callTool).toHaveBeenCalledTimes(2);
    expect(result.coverage.liveCalls).toBe(2);
    expect(result.coverage.capped).toBe(true);
    expect(result.coverage.combinations).toBe(15);
    expect(result.coverage.waiting).toBe(15 - result.coverage.priced);
    expect(result.summary).toContain('of 15 combinations checked');
    expect(result.summary).toContain('waiting for a price check');
    expect(result.summary).toContain('limited per visit');
    // Every pair is still there to be listed, priced or not.
    expect(result.pairs).toHaveLength(15);
  });

  it('has a default cap of six live calls', () => {
    expect(BEST_OPTIONS_MAX_LIVE_CALLS).toBe(6);
  });

  it('serves a second view from storage with no live call', async () => {
    const { callTool, deps } = setup();
    const first = await loadBestOptions(REQUEST, deps);
    callTool.mockClear();

    const second = await loadBestOptions(REQUEST, deps);

    expect(callTool).not.toHaveBeenCalled();
    expect(second.coverage.liveCalls).toBe(0);
    expect(second.coverage.fromStorage).toBe(3);
    expect(second.candidates.length).toBe(first.candidates.length);
  });

  it('goes out at the budget with what storage has, and says a place is still running', async () => {
    const never = vi.fn(() => new Promise<never>(() => undefined));
    const { deps } = setup({
      client: { callTool: never, close: async () => undefined } as unknown as McpClient,
      budgetMs: 20,
    });

    const result = await loadBestOptions(REQUEST, deps);

    expect(result.candidates).toEqual([]);
    expect(result.coverage.stillRunning).toBe(3);
    expect(result.summary).toContain('0 of 9 combinations checked, 9 waiting');
    expect(result.summary).toContain('still being checked');
  });

  it('shows stored rows within the budget when the live provider never answers', async () => {
    const T0 = Date.parse('2026-12-01T10:00:00.000Z');
    let clock = T0;
    const { deps } = setup({ now: () => clock });
    await loadBestOptions(REQUEST, deps);

    // Thirteen hours on, the stored answers are due a live check that never comes back.
    clock = T0 + 13 * 3_600_000;
    const never = vi.fn(() => new Promise<never>(() => undefined));
    const started = Date.now();
    const result = await loadBestOptions(REQUEST, {
      ...deps,
      client: { callTool: never, close: async () => undefined } as unknown as McpClient,
      budgetMs: 50,
    });

    expect(Date.now() - started).toBeLessThan(1500);
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.coverage.fallbackNote).toContain('live check did not finish');
  });

  it('reads storage alone without asking the provider', async () => {
    const { callTool, deps } = setup();
    const first = await loadBestOptions(REQUEST, deps);
    callTool.mockClear();

    const result = await loadBestOptions(REQUEST, { ...deps, storedOnly: true, maxLiveCalls: 0 });

    expect(callTool).not.toHaveBeenCalled();
    expect(result.candidates.length).toBe(first.candidates.length);
    expect(result.coverage.stillRunning).toBe(0);
  });

  describe('explicit search freshness (12 hours)', () => {
    const HOUR = 3_600_000;
    const T0 = Date.parse('2026-12-01T10:00:00.000Z');

    it('reads a 30-minute-old stored answer with no live call, a 13-hour-old one with one per origin', async () => {
      let clock = T0;
      const { callTool, deps } = setup({ now: () => clock });
      await loadBestOptions(REQUEST, deps);
      callTool.mockClear();

      clock = T0 + 30 * 60_000;
      const young = await loadBestOptions(REQUEST, deps);
      expect(callTool).not.toHaveBeenCalled();
      expect(young.coverage.fallbackNote).toBeNull();

      clock = T0 + 13 * HOUR;
      const old = await loadBestOptions(REQUEST, deps);
      expect(callTool).toHaveBeenCalledTimes(3);
      expect(old.coverage.liveCalls).toBe(3);
      expect(old.coverage.fallbackNote).toBeNull();
    });

    it('keeps the 6-call cap when stored answers are older than 12 hours', async () => {
      let clock = T0;
      const { callTool, deps } = setup({ now: () => clock, maxLiveCalls: 2 });
      const five: BestOptionsRequest = { ...REQUEST, origins: ['KSC', 'BUD', 'VIE', 'BTS', 'TAT'] };
      await loadBestOptions(five, { ...deps, maxLiveCalls: 5 });
      callTool.mockClear();

      clock = T0 + 13 * HOUR;
      const result = await loadBestOptions(five, deps);
      expect(callTool).toHaveBeenCalledTimes(2);
      expect(result.coverage.capped).toBe(true);
    });

    it('returns the stored answer flagged as a fallback, with its age, when the live call fails', async () => {
      let clock = T0;
      const { callTool, deps } = setup({ now: () => clock });
      await loadBestOptions(REQUEST, deps);
      callTool.mockReset();
      callTool.mockResolvedValue(err(new AppError('PROVIDER_TIMEOUT', 'timed out')) as never);

      clock = T0 + 13 * HOUR + 60_000;
      const result = await loadBestOptions(REQUEST, deps);

      expect(callTool).toHaveBeenCalledTimes(3);
      expect(result.candidates.length).toBeGreaterThan(0);
      expect(result.coverage.fallbackNote).toBe('checked 13 h ago, live check did not finish');
      expect(result.summary).toContain('live check did not finish');
    });

    it('never returns a stored answer for other dates', async () => {
      const { callTool, deps } = setup();
      await loadBestOptions(REQUEST, deps);
      callTool.mockClear();

      const other = await loadBestOptions({ ...REQUEST, latestReturn: '2027-03-01' }, deps);

      expect(callTool).toHaveBeenCalledTimes(3);
      expect(other.coverage.fromStorage).toBe(0);
    });
  });

  it('reads a pair from the offer, never from the origin that was asked', async () => {
    const { deps } = setup();
    const result = await loadBestOptions(
      { ...REQUEST, origins: ['BUD'], destinations: ['AYT'] },
      deps,
    );

    // The fixture's trips fly VIE to AYT; BUD was not asked for that pair, so it is not claimed.
    expect(result.candidates).toEqual([]);
    expect(result.pairs).toEqual([{ origin: 'BUD', destination: 'AYT' }]);
  });

  it('makes no call for a code the catalogue does not know', async () => {
    const { callTool, deps } = setup();
    const result = await loadBestOptions(
      { ...REQUEST, origins: ['QQQ', 'VIE'], destinations: ['AYT'] },
      deps,
    );

    expect(callTool).toHaveBeenCalledTimes(1);
    expect(callTool.mock.calls[0]?.[1].flyFrom).toBe('VIE');
    expect(result.pairs).toEqual([{ origin: 'VIE', destination: 'AYT' }]);
  });

  it('keys storage by the sorted places and the nights', () => {
    expect(destinationKey(['spu', 'AYT', 'MLA', 'AYT'], 4, 14)).toBe('AYT,MLA,SPU@4-14');
  });

  it('stores a live answer under its real pair, so another page can find it', async () => {
    const { deps } = setup();
    const result = await loadBestOptions(
      { ...REQUEST, origins: ['VIE'], destinations: ['AYT'] },
      deps,
    );
    const first = result.candidates[0]!;
    const row = await deps.repository.get({
      origin: 'VIE',
      destination: 'AYT',
      departureDate: first.departureDate,
      returnDate: first.returnDate,
      adults: REQUEST.passengers,
      currency: 'EUR',
    });
    expect(row).not.toBeNull();
  });
});

type Writable<T> = { -readonly [K in keyof T]: Writable<T[K]> };

describe('storeRealPairs', () => {
  function offerTo(destination: string): Writable<FlightOffer> {
    const parsed = parseSearchFlight<FlightOffer>(
      FIXTURE,
      '2026-11-01T00:00:00.000Z',
      mapReturnItinerary,
    );
    if ('failed' in parsed) throw new Error('fixture unusable');
    const offer = structuredClone(parsed.items[0]!) as Writable<FlightOffer>;
    offer.outbound.segments[offer.outbound.segments.length - 1]!.destination = destination;
    offer.inbound.segments[0]!.origin = destination;
    return offer;
  }

  it('writes one row per real pair: after an answer for AYT and MLA, both exist', async () => {
    const repository = createMemoryRepositories().kiwiOffers;
    const ayt = offerTo('AYT');
    const mla = offerTo('MLA');

    const stored = await storeRealPairs(repository, [ayt, mla], 2, '2026-11-01T00:00:00.000Z');

    expect(stored).toBe(2);
    const rows = await repository.listDepartingBefore('2100-01-01');
    expect(rows.map((r) => r.destination).sort()).toEqual(['AYT', 'MLA']);
    expect(rows.every((r) => r.origin === 'VIE' && r.adults === 2)).toBe(true);
  });

  it('never stores a route that touches no home airport', async () => {
    const repository = createMemoryRepositories().kiwiOffers;
    const offer = offerTo('MLA');
    offer.outbound.segments[0]!.origin = 'LHR';
    offer.inbound.segments[offer.inbound.segments.length - 1]!.destination = 'LHR';
    expect(await storeRealPairs(repository, [offer], 1, '2026-11-01T00:00:00.000Z')).toBe(0);
  });
});
