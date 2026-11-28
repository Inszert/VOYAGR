import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who a Kiwi call is for. A call made inside `runAsRefresh` is the worker's background refresh and
 * spends the refresh budget; everything else is a lookup for a person and spends the web budget.
 * The rule is written in `constants.ts`.
 */
export type McpPurpose = 'web' | 'refresh';

const storage = new AsyncLocalStorage<McpPurpose>();

export function runAsRefresh<T>(work: () => Promise<T>): Promise<T> {
  return storage.run('refresh', work);
}

export function currentMcpPurpose(): McpPurpose {
  return storage.getStore() ?? 'web';
}

/**
 * `KIWI_REFRESH_DAILY_BUDGET`, or the default. Read here because `src/lib/env.ts` is frozen for
 * this change; fold it into the env schema when that file is next open.
 */
export function readRefreshBudget(raw: string | undefined, fallback: number): number {
  const parsed = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 100_000 ? parsed : fallback;
}
