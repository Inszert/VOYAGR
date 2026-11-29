import { getEnv } from '@/lib/env';
import type { BudgetCounterStore } from '@/lib/window-budget';
import { connectIoRedis } from './redis';

/**
 * The shared counter store for call budgets: the same Redis (and the same ioredis client
 * factory) the cache uses, or `null` when `REDIS_URL` is unset, where budgets count in memory.
 * The connection is opened on the first budget spend, never at import or build.
 */

declare global {
  var __voyagrBudgetStore: { url: string; store: BudgetCounterStore } | undefined;
}

export function getBudgetCounterStore(): BudgetCounterStore | null {
  let url: string | undefined;
  try {
    url = getEnv().REDIS_URL;
  } catch {
    return null;
  }
  if (!url) return null;

  const existing = globalThis.__voyagrBudgetStore;
  if (existing && existing.url === url) return existing.store;

  const connect = connectIoRedis(url);
  let client: Promise<BudgetCounterStore> | undefined;
  const connection = (): Promise<BudgetCounterStore> => {
    client ??= connect().then(
      (redis) => redis as unknown as BudgetCounterStore,
      (error: unknown) => {
        client = undefined;
        throw error;
      },
    );
    return client;
  };
  const store: BudgetCounterStore = {
    incr: async (key) => (await connection()).incr(key),
    expire: async (key, seconds) => (await connection()).expire(key, seconds),
    decr: async (key) => {
      const redis = await connection();
      return redis.decr ? redis.decr(key) : 0;
    },
  };
  globalThis.__voyagrBudgetStore = { url, store };
  return store;
}
