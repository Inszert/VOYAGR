import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowBudget, type BudgetCounterStore } from './window-budget';

const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => ({
  getLogger: () => ({ warn, info: vi.fn(), debug: vi.fn(), error: vi.fn() }),
}));

/** A Redis-like counter store: INCR and EXPIRE over a map, with the TTLs it was given. */
function fakeRedis() {
  const counts = new Map<string, number>();
  const ttls = new Map<string, number>();
  const store: BudgetCounterStore = {
    async incr(key) {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    },
    async expire(key, seconds) {
      ttls.set(key, seconds);
      return 1;
    },
  };
  return { store, counts, ttls };
}

const DAY = 86_400_000;
let clock = Date.UTC(2026, 10, 29, 23, 0, 0);

beforeEach(() => {
  warn.mockClear();
  clock = Date.UTC(2026, 10, 29, 23, 0, 0);
});

describe('WindowBudget', () => {
  it('counts in memory without a store and refuses at the limit', async () => {
    const budget = new WindowBudget({ name: 'mcp.web', limit: 2, windowMs: DAY, now: () => clock });
    expect((await budget.take()).allowed).toBe(true);
    expect((await budget.take()).allowed).toBe(true);
    const refused = await budget.take();
    expect(refused).toMatchObject({ allowed: false, used: 2, limit: 2, left: 0 });
    expect(refused.resetInSeconds).toBe(3600);
  });

  it('two budgets on one store share the count, under a key named for the limiter and the day', async () => {
    const { store, counts, ttls } = fakeRedis();
    const make = () =>
      new WindowBudget({ name: 'mcp.web', limit: 3, windowMs: DAY, store, now: () => clock });
    const web = make();
    const worker = make();
    expect((await web.take()).allowed).toBe(true);
    expect((await worker.take()).allowed).toBe(true);
    expect((await web.take()).allowed).toBe(true);
    expect((await worker.take()).allowed).toBe(false);
    expect([...counts.keys()]).toEqual(['voyagr:budget:mcp.web:2026-11-29']);
    expect(ttls.get('voyagr:budget:mcp.web:2026-11-29')).toBe(3600 + 60);
  });

  it('a new window is a new key', async () => {
    const { store, counts } = fakeRedis();
    const budget = new WindowBudget({
      name: 'day-prices',
      limit: 1,
      windowMs: 60_000,
      store,
      now: () => clock,
    });
    expect((await budget.take()).allowed).toBe(true);
    expect((await budget.take()).allowed).toBe(false);
    clock += 60_000;
    expect((await budget.take()).allowed).toBe(true);
    expect(counts.size).toBe(2);
  });

  it('logs a refusal once per window with limiter, used, left and reset, never per call', async () => {
    const budget = new WindowBudget({
      name: 'mcp.refresh',
      limit: 1,
      windowMs: DAY,
      now: () => clock,
    });
    await budget.take();
    for (let i = 0; i < 5; i += 1) await budget.take();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toEqual({
      limiter: 'mcp.refresh',
      used: 1,
      budgetLeft: 0,
      resetInSeconds: 3600,
    });
    clock += DAY;
    await budget.take();
    await budget.take();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('falls back to counting in memory when the store fails, and says so once', async () => {
    const broken: BudgetCounterStore = {
      incr: async () => {
        throw new Error('ECONNREFUSED');
      },
      expire: async () => 0,
    };
    const budget = new WindowBudget({
      name: 'mcp.web',
      limit: 1,
      windowMs: DAY,
      store: broken,
      now: () => clock,
    });
    expect((await budget.take()).allowed).toBe(true);
    expect((await budget.take()).allowed).toBe(false);
    const messages = warn.mock.calls.map((c) => String(c[1]));
    expect(messages.filter((m) => m.includes('budget store unavailable'))).toHaveLength(1);
  });

  it('retries the expiry on the next call when expire threw after the first increment', async () => {
    const { store, ttls } = fakeRedis();
    let thrown = false;
    const flaky: BudgetCounterStore = {
      incr: store.incr,
      async expire(key, seconds) {
        if (!thrown) {
          thrown = true;
          throw new Error('connection reset');
        }
        return store.expire(key, seconds);
      },
    };
    const budget = new WindowBudget({
      name: 'mcp.web',
      limit: 5,
      windowMs: DAY,
      store: flaky,
      now: () => clock,
    });
    await budget.take();
    expect(ttls.size).toBe(0);
    await budget.take();
    expect([...ttls.values()]).toEqual([3600 + 60]);
  });
});
