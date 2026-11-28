import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMcpClient } from './client';
import { scriptedTransport, type FakeBehaviour } from './fake-transport';

afterEach(() => vi.useRealTimers());

const OK: FakeBehaviour = { text: '{"ok":true}' };

function build(script: FakeBehaviour[], waited: number[], random = () => 0) {
  const transport = scriptedTransport(script);
  const client = createMcpClient({
    transportFactory: transport.factory,
    sleep: async (ms) => {
      waited.push(ms);
    },
    random,
    minIntervalMs: 0,
    budgetStore: null,
  });
  return { client, transport };
}

describe('rate-limit backoff', () => {
  it('waits 1 s then 2 s on a 429, retries twice, then returns RATE_LIMITED with retryAfterSeconds', async () => {
    const waited: number[] = [];
    const { client, transport } = build([{ http: 429 }], waited);
    const result = await client.callTool('search-flight', {});
    expect(transport.calls()).toBe(3);
    expect(waited).toEqual([1000, 2000]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('RATE_LIMITED');
      expect(result.error.retryAfterSeconds).toBe(30);
    }
  });

  it('adds jitter on top of the exponential wait', async () => {
    const waited: number[] = [];
    const { client } = build([{ http: 429 }], waited, () => 1);
    await client.callTool('search-flight', {});
    expect(waited).toEqual([1250, 2500]);
  });

  it('honours Retry-After in seconds, capped at 30 s', async () => {
    const waited: number[] = [];
    const { client } = build(
      [{ http: 429, retryAfter: 7 }, { http: 429, retryAfter: 120 }, OK],
      waited,
    );
    const result = await client.callTool('search-flight', {});
    expect(result.ok).toBe(true);
    expect(waited).toEqual([7000, 30_000]);
  });

  it('reports the Retry-After it was given when it gives up', async () => {
    const waited: number[] = [];
    const { client } = build([{ http: 429, retryAfter: 9 }], waited);
    const result = await client.callTool('search-flight', {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.retryAfterSeconds).toBe(9);
  });

  it('treats a rate-limit answer in the text as a 429', async () => {
    const waited: number[] = [];
    const { client, transport } = build([{ text: 'Rate limit exceeded' }, OK], waited);
    const result = await client.callTool('search-flight', {});
    expect(result.ok).toBe(true);
    expect(transport.calls()).toBe(2);
    expect(waited).toEqual([1000]);
  });

  it('waits on the real sleep under fake timers', async () => {
    vi.useFakeTimers();
    const transport = scriptedTransport([{ http: 429 }, OK]);
    const client = createMcpClient({
      transportFactory: transport.factory,
      random: () => 0,
      minIntervalMs: 0,
      budgetStore: null,
    });
    const pending = client.callTool('search-flight', {});
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).ok).toBe(true);
    expect(transport.calls()).toBe(2);
  });

  it('identical concurrent calls share one attempt', async () => {
    const { client, transport } = build([OK], []);
    const [a, b, c] = await Promise.all([
      client.callTool('search-flight', { a: 1, b: 2 }),
      client.callTool('search-flight', { b: 2, a: 1 }),
      client.callTool('search-flight', { a: 1, b: 3 }),
    ]);
    expect([a.ok, b.ok, c.ok]).toEqual([true, true, true]);
    expect(transport.calls()).toBe(2);
  });

  it('two clients on one counter store spend one daily budget', async () => {
    const counts = new Map<string, number>();
    const budgetStore = {
      incr: async (k: string) => {
        counts.set(k, (counts.get(k) ?? 0) + 1);
        return counts.get(k)!;
      },
      expire: async () => 1,
    };
    const make = () =>
      createMcpClient({
        transportFactory: scriptedTransport([OK]).factory,
        sleep: async () => undefined,
        minIntervalMs: 0,
        dailyBudget: 2,
        budgetStore,
        now: () => Date.UTC(2026, 10, 29, 12),
      });
    const web = make();
    const other = make();
    expect((await web.callTool('t', { n: 1 })).ok).toBe(true);
    expect((await other.callTool('t', { n: 2 })).ok).toBe(true);
    const refused = await web.callTool('t', { n: 3 });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error.code).toBe('RATE_LIMITED');
      expect(refused.error.retryAfterSeconds).toBe(12 * 3600);
    }
  });
});
