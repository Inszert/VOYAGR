import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryRepositories } from '@/db/memory';
import { LAUNCH_SET } from '@/discovery/launch-set';
import { AppError } from '@/lib/errors';
import { err, ok } from '@/lib/result';
import { KIWI_ANSWER_ATTEMPTS } from '@/providers/flights/kiwi-mcp';
import type { McpClient } from '@/providers/mcp/client';
import { toPopularNowCards } from '@/components/home/popular-now-data';
import { loadStoredPopular } from '@/search/stored-popular';
import { offerFor } from '@/search/stored-prices.fixture';
import { storeRealPairs } from '@/search/best-options-loader';
import {
  runSeedHomeFlights,
  SEED_BATCH_SIZE,
  startSeedHomeScheduler,
  type SeedWindow,
} from './seed-home-flights';

const logs = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('@/lib/logger', () => ({ getLogger: () => logs }));

const FIXTURE = readFileSync(
  fileURLToPath(
    new URL('../providers/mcp/fixtures/kiwi-search-flight-vie-ayt-return.raw.txt', import.meta.url),
  ),
  'utf8',
);
// The fixture's trip leaves on 2026-12-12 and is back on the 19th.
const WINDOW: SeedWindow = {
  from: '2026-12-01',
  to: '2026-12-31',
  nights: 7,
  passengers: 1,
  currency: 'EUR',
};
const NOW = Date.parse('2026-11-29T12:00:00.000Z');

/** What Kiwi answers: one offer per asked destination, from the asked origin. */
function answerFor(args: Record<string, unknown>): string {
  const base = JSON.parse(FIXTURE) as { itineraries: unknown[] };
  const first = JSON.stringify(base.itineraries[0]);
  const items = String(args.flyTo)
    .split(',')
    .map((dest, i) =>
      JSON.parse(
        first
          .replaceAll('VIE', String(args.flyFrom))
          .replaceAll('AYT', dest)
          .replace('"price": 367.0', `"price": ${100 + i}.0`),
      ),
    );
  return JSON.stringify({ ...base, itineraries: items, resultsCount: items.length });
}

function setup(
  respond: (args: Record<string, unknown>, call: number) => ReturnType<McpClient['callTool']>,
) {
  let call = 0;
  const callTool = vi.fn((_name: string, args: Record<string, unknown>) =>
    respond(args, (call += 1)),
  );
  const client = { callTool, close: async () => undefined } as unknown as McpClient;
  const repositories = createMemoryRepositories();
  const run = () =>
    runSeedHomeFlights({ repositories, client: () => client, window: WINDOW, now: () => NOW });
  return { callTool, repositories, run };
}

const answers = async (args: Record<string, unknown>) => ok({ text: answerFor(args) });

describe('runSeedHomeFlights', () => {
  it('asks for 6 places at a time, one call per origin per batch, one_for_city', async () => {
    const { callTool, run } = setup(answers);

    const result = await run();

    const calls = callTool.mock.calls.map((c) => c[1]);
    // KSC has all 28 places; BUD is one of them, so it asks for 27. 5 batches each.
    expect(calls).toHaveLength(10);
    expect(calls.filter((a) => a.flyFrom === 'KSC')).toHaveLength(5);
    expect(calls.filter((a) => a.flyFrom === 'BUD')).toHaveLength(5);
    for (const a of calls) {
      expect(String(a.flyTo).split(',').length).toBeLessThanOrEqual(SEED_BATCH_SIZE);
      expect(a.one_for_city).toBe(true);
      expect(a.nights_in_dst_from).toBe(7);
      expect(a.nights_in_dst_to).toBe(7);
      expect(a.adults).toBe(1);
      expect(a.currency).toBe('EUR');
      expect(String(a.flyFrom)).not.toContain(',');
    }
    expect(String(calls[0]!.flyTo).split(',')).toEqual(LAUNCH_SET.slice(0, 6));
    expect(result.stopped).toBe('done');
    expect(LAUNCH_SET).toHaveLength(28);
  });

  it('skips pairs that already have a fresh row and asks again for old ones', async () => {
    const { callTool, repositories, run } = setup(answers);
    const store = repositories.kiwiOffers;
    // Fresh: KSC to AYT. Old (13 hours): KSC to PMI.
    await storeRealPairs(store, [offerFor('KSC', 'AYT', 5000)], 1, new Date(NOW).toISOString());
    await storeRealPairs(
      store,
      [offerFor('KSC', 'PMI', 5000)],
      1,
      new Date(NOW - 13 * 3_600_000).toISOString(),
    );

    const result = await run();

    const ksc = callTool.mock.calls.map((c) => c[1]).filter((a) => a.flyFrom === 'KSC');
    const asked = ksc.flatMap((a) => String(a.flyTo).split(','));
    expect(asked).not.toContain('AYT');
    expect(asked).toContain('PMI');
    expect(asked).toHaveLength(27);
    expect(result.skipped).toBe(1);
  });

  it('asks a failed batch again, up to the answer attempts, then goes on', async () => {
    const { callTool, run } = setup(async (args, call) =>
      call <= KIWI_ANSWER_ATTEMPTS
        ? ok({
            text: JSON.stringify({
              currency: 'EUR',
              itineraries: [],
              error: 'something went wrong',
            }),
          })
        : ok({ text: answerFor(args) }),
    );

    const result = await run();

    // The first batch is asked KIWI_ANSWER_ATTEMPTS times and given up; 9 others once each.
    expect(callTool).toHaveBeenCalledTimes(KIWI_ANSWER_ATTEMPTS + 9);
    expect(result.failedBatches).toBe(1);
  });

  it('stops with one log line when the refresh budget is spent', async () => {
    const { callTool, run } = setup(async (args, call) =>
      call <= 2
        ? ok({ text: answerFor(args) })
        : err(
            new AppError('RATE_LIMITED', 'The daily budget is used up.', {
              context: { budgetSpent: 'refresh' },
              retryAfterSeconds: 3600,
            }),
          ),
    );
    logs.warn.mockClear();
    logs.info.mockClear();

    const result = await run();

    expect(callTool).toHaveBeenCalledTimes(3);
    expect(result.stopped).toBe('budget');
    expect(logs.warn).toHaveBeenCalledTimes(1);
    expect(logs.warn.mock.calls[0]![1]).toContain('spent');
  });

  it('stores rows that the stored Popular block then reads, more than three cards', async () => {
    const { repositories, run } = setup(answers);
    await run();

    const { inputs } = await loadStoredPopular(
      repositories.kiwiOffers,
      {
        origins: 'KSC,BUD',
        earliestDeparture: '2026-12-01',
        latestReturn: '2026-12-31',
        minNights: '1',
        passengers: '1',
        currency: 'EUR',
      },
      {},
      (code, origin) => `/explore?origins=${origin}&destinations=${code}`,
    );
    const cards = toPopularNowCards(inputs, 'cached', 1);

    expect(inputs.length).toBeGreaterThan(3);
    expect(cards.length).toBeGreaterThan(3);
    expect(new Set(inputs.map((i) => i.card.code)).size).toBe(inputs.length);
  });
});

describe('startSeedHomeScheduler', () => {
  it('enqueues a run at once, with the window as its dedupe key', async () => {
    const enqueue = vi.fn(async () => 'id');
    const scheduler = startSeedHomeScheduler({ enqueue }, { everyHours: 6, now: () => NOW });
    await Promise.resolve();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]).toMatchObject([
      'flights.seed-home',
      expect.anything(),
      { dedupeKey: expect.stringContaining('flights.seed-home:') },
    ]);
    scheduler.stop();
  });
});
