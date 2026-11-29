import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCacheStore } from '@/cache/memory';
import { createMemoryRepositories } from '@/db/memory';
import { REDACTED_PATHS } from '@/lib/logger';
import { KiwiReadPath, KIWI_OFFERS_SCHEMA_VERSION } from '../flights/kiwi-read-path';
import { createKiwiMcpFlightProvider, describeUnusable } from '../flights/kiwi-mcp';
import { createMcpClient, type McpClientOptions } from './client';
import { MCP_DEFAULT_REFRESH_BUDGET } from './constants';
import { readRefreshBudget, runAsRefresh } from './purpose';
import { scriptedTransport, type FakeBehaviour } from './fake-transport';

/** Every logger in the process is this one, so the tests read what was really written. */
const lines = vi.hoisted(
  () => [] as { level: string; fields: Record<string, unknown>; msg: string }[],
);
vi.mock('@/lib/logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/logger')>();
  const make = (level: string) => (fields: unknown, msg?: string) => {
    if (typeof fields === 'string') lines.push({ level, fields: {}, msg: fields });
    else lines.push({ level, fields: fields as Record<string, unknown>, msg: msg ?? '' });
  };
  const fake = {
    debug: make('debug'),
    info: make('info'),
    warn: make('warn'),
    error: make('error'),
  };
  return { ...original, getLogger: () => fake };
});

const RETURN_FIXTURE = readFileSync(
  fileURLToPath(new URL('./fixtures/kiwi-search-flight-vie-ayt-return.raw.txt', import.meta.url)),
  'utf8',
);
const SOMETHING_WENT_WRONG = JSON.stringify({
  query: 'q',
  currency: 'EUR',
  itineraries: [],
  error: 'Something went wrong.',
  resultsCount: 0,
});
const QUERY = {
  origins: ['VIE'],
  destinations: ['AYT'],
  departureDate: '2026-12-12',
  returnDate: '2026-12-19',
  passengers: 2,
  currency: 'EUR',
} as const;

function harness(script: FakeBehaviour[], extra: Partial<McpClientOptions> = {}) {
  const clock = { t: Date.UTC(2026, 11, 1) };
  const transport = scriptedTransport(script);
  const client = createMcpClient({
    transportFactory: transport.factory,
    sleep: async (ms) => {
      clock.t += ms;
    },
    random: () => 0,
    now: () => clock.t,
    minIntervalMs: 0,
    ...extra,
  });
  return { client, clock, transport };
}

beforeEach(() => {
  lines.length = 0;
});

describe('the fields that explain a failure survive the logger', () => {
  it('none of them is on the redaction list', () => {
    for (const field of [
      'reason',
      'detail',
      'attempt',
      'bytes',
      'snippet',
      'httpStatus',
      'message',
    ]) {
      expect(REDACTED_PATHS).not.toContain(field);
      expect(REDACTED_PATHS).not.toContain(`*.${field}`);
    }
  });
});

describe('a failed Kiwi answer says what happened in the line itself', () => {
  it('"something went wrong" with no itineraries: reason, attempt, bytes, snippet, and plain words', async () => {
    const transport = scriptedTransport([
      { text: SOMETHING_WENT_WRONG },
      { text: SOMETHING_WENT_WRONG },
    ]);
    const client = createMcpClient({
      transportFactory: transport.factory,
      sleep: async () => undefined,
      random: () => 0,
      minIntervalMs: 0,
    });
    const provider = createKiwiMcpFlightProvider({ client });
    const result = await provider.searchFlights(QUERY);
    expect(result.ok).toBe(false);

    const unusable = lines.filter((l) => l.msg.startsWith('kiwi answer unusable'));
    expect(unusable.map((l) => l.msg)).toEqual([
      'kiwi answer unusable: server said something went wrong (no itineraries) (attempt 1 of 4, asking again)',
      'kiwi answer unusable: server said something went wrong (no itineraries) (attempt 2 of 4, asking again)',
      'kiwi answer unusable: server said something went wrong (no itineraries) (attempt 3 of 4, asking again)',
      'kiwi answer unusable: server said something went wrong (no itineraries) (attempt 4 of 4, giving up)',
    ]);
    expect(unusable[3]!.fields).toMatchObject({
      reason: 'server_error',
      detail: 'Something went wrong.',
      attempt: 4,
      bytes: SOMETHING_WENT_WRONG.length,
    });
    expect(String(unusable[3]!.fields['snippet'])).toBe(SOMETHING_WENT_WRONG.slice(0, 200));
  });

  it('a wrong shape names the schema field; not-JSON says so with its size', () => {
    expect(
      describeUnusable({ failed: 'unrecognised', detail: 'itineraries: invalid_type' }, 40),
    ).toBe('answer has an unexpected shape (itineraries: invalid_type)');
    expect(describeUnusable({ failed: 'not_json' }, 123)).toBe('answer is not JSON (123 bytes)');
  });

  it('an MCP failure carries the HTTP status and the start of the message, in the text too', async () => {
    const { client } = harness([{ http: 503 }], { maxRetries: 0 });
    await client.callTool('search-flight', {});
    const line = lines.find((l) => l.fields['tool'] === 'search-flight')!;
    expect(line.fields['httpStatus']).toBe(503);
    expect(String(line.fields['message']).length).toBeLessThanOrEqual(200);
    expect(line.msg).toMatch(/^mcp call failed \(attempt 1 of 1, http_503, HTTP 503, will retry\)/);
  });
});

describe('the refresh has its own budget', () => {
  it('the rule: 60 by default, parsed leniently', () => {
    expect(MCP_DEFAULT_REFRESH_BUDGET).toBe(60);
    expect(readRefreshBudget(undefined, 60)).toBe(60);
    expect(readRefreshBudget('25', 60)).toBe(25);
    expect(readRefreshBudget('abc', 60)).toBe(60);
    expect(readRefreshBudget('-3', 60)).toBe(60);
  });

  it('a spent refresh stops with one log line and leaves the web budget whole', async () => {
    const OK: FakeBehaviour = { text: '{"ok":true}' };
    const { client, transport } = harness([OK], { dailyBudget: 5, refreshDailyBudget: 2 });

    const results = await runAsRefresh(async () => {
      const out = [];
      for (let i = 0; i < 6; i += 1) out.push(await client.callTool('search-flight', {}));
      return out;
    });
    expect(results.map((r) => r.ok)).toEqual([true, true, false, false, false, false]);
    expect(transport.calls()).toBe(2);
    const refused = results[2]!;
    if (!refused.ok) expect(refused.error.code).toBe('RATE_LIMITED');
    expect(lines.filter((l) => l.msg.startsWith('budget mcp.refresh refused a call'))).toHaveLength(
      1,
    );

    // The web still has all five of its calls.
    for (let i = 0; i < 5; i += 1)
      expect((await client.callTool('search-flight', {})).ok).toBe(true);
    expect(transport.calls()).toBe(7);
    expect((await client.callTool('search-flight', {})).ok).toBe(false);
  });

  it('the web spending its budget does not stop the refresh', async () => {
    const OK: FakeBehaviour = { text: '{"ok":true}' };
    const { client } = harness([OK], { dailyBudget: 1, refreshDailyBudget: 1 });
    expect((await client.callTool('search-flight', {})).ok).toBe(true);
    expect((await client.callTool('search-flight', {})).ok).toBe(false);
    expect((await runAsRefresh(() => client.callTool('search-flight', {}))).ok).toBe(true);
  });

  it('starts again the next UTC day, with one new line when it is spent again', async () => {
    const OK: FakeBehaviour = { text: '{"ok":true}' };
    const { client, clock } = harness([OK], { refreshDailyBudget: 1 });
    const refresh = () => runAsRefresh(() => client.callTool('search-flight', {}));
    await refresh();
    await refresh();
    clock.t += 24 * 3600 * 1000;
    expect((await refresh()).ok).toBe(true);
    await refresh();
    expect(lines.filter((l) => l.msg.startsWith('budget mcp.refresh refused a call'))).toHaveLength(
      2,
    );
  });
});

describe('a failed answer serves the stored offer with its age', () => {
  it('stored offer + "something went wrong" twice = the stored offer, stale, aged, no error page', async () => {
    const now = Date.parse('2026-12-01T12:00:00.000Z');
    const transport = scriptedTransport([
      { text: SOMETHING_WENT_WRONG },
      { text: SOMETHING_WENT_WRONG },
    ]);
    const client = createMcpClient({
      transportFactory: transport.factory,
      sleep: async () => undefined,
      random: () => 0,
      minIntervalMs: 0,
    });
    const provider = createKiwiMcpFlightProvider({ client });

    // A real stored offer: the recorded 15-itinerary answer, parsed by the adapter.
    const good = createKiwiMcpFlightProvider({
      client: createMcpClient({
        transportFactory: scriptedTransport([{ text: RETURN_FIXTURE }]).factory,
        sleep: async () => undefined,
        random: () => 0,
        minIntervalMs: 0,
      }),
    });
    const seeded = await good.searchFlights(QUERY);
    if (!seeded.ok) throw seeded.error;
    const offers = seeded.value.items.slice(0, 1);

    const cache = new MemoryCacheStore({ now: () => now });
    const repository = createMemoryRepositories({ now: () => now }).kiwiOffers;
    const observedAt = new Date(now - 14 * 3_600_000).toISOString();
    await repository.put({
      origin: 'VIE',
      destination: 'AYT',
      departureDate: '2026-12-12',
      returnDate: '2026-12-19',
      adults: 2,
      currency: 'EUR',
      schemaVersion: KIWI_OFFERS_SCHEMA_VERSION,
      offers,
      observedAt,
    });

    const path = new KiwiReadPath({ provider, cache, repository, now: () => now });
    const result = await path.lookup({
      origin: 'VIE',
      destination: 'AYT',
      departureDate: '2026-12-12',
      returnDate: '2026-12-19',
      adults: 2,
      currency: 'EUR',
    });

    expect(transport.calls()).toBe(4);
    expect(result.status).toBe('stale');
    expect(result.offers).toEqual(offers);
    expect(result.observedAt).toBe(observedAt);
    expect(result.ageMs).toBe(14 * 3_600_000);
    expect(result.label).toBe('checked 14 h ago');

    const said = lines.find((l) => l.msg.startsWith('kiwi lookup failed'))!;
    expect(said.msg).toBe(
      'kiwi lookup failed (PROVIDER_ERROR: Kiwi returned an unrecognised response); serving the stored value, checked 14 h ago',
    );
  });
});
