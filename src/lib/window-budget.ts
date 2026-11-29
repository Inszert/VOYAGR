import { getLogger } from '@/lib/logger';

/**
 * A call budget over a fixed window (a UTC day, a minute), optionally shared across processes.
 *
 * With a counter store (Redis) every web instance and the worker spend the same budget: an
 * atomic INCR on a key named for the limiter and the window, with an EXPIRE set when the key is
 * created. Without one, or when the store fails, the budget falls back to a per-process counter,
 * which is the behaviour before this existed. A broken store never refuses a call by itself.
 *
 * A refusal is logged once per window, never per call.
 */

const log = getLogger('lib.window-budget');

/** The two Redis commands a budget needs. */
export interface BudgetCounterStore {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  /** Gives back one count, so a refused call does not use up the window. Optional for simple stores. */
  decr?(key: string): Promise<number>;
}

export interface BudgetDecision {
  readonly allowed: boolean;
  readonly used: number;
  readonly limit: number;
  readonly left: number;
  readonly resetInSeconds: number;
}

export interface WindowBudgetOptions {
  /** 'mcp.web', 'mcp.refresh', 'day-prices'. Part of the key and of the log line; never a secret. */
  readonly name: string;
  readonly limit: number;
  readonly windowMs: number;
  /** A store, or a function that finds one when first needed; `null` means in-memory only. */
  readonly store?: BudgetCounterStore | null | (() => BudgetCounterStore | null);
  readonly now?: () => number;
}

const DAY_MS = 86_400_000;

export function budgetKey(name: string, windowMs: number, windowIndex: number): string {
  const label =
    windowMs === DAY_MS
      ? new Date(windowIndex * windowMs).toISOString().slice(0, 10)
      : `${windowMs}ms-${windowIndex}`;
  return `voyagr:budget:${name}:${label}`;
}

export class WindowBudget {
  private localWindow = -1;
  private localUsed = 0;
  private loggedWindow = -1;
  private storeFailureLoggedWindow = -1;
  /** A key whose first increment was counted but whose expiry has not been set yet. */
  private unexpired: string | null = null;

  constructor(private readonly options: WindowBudgetOptions) {}

  private store(): BudgetCounterStore | null {
    const store = this.options.store;
    if (typeof store === 'function') {
      try {
        return store();
      } catch {
        return null;
      }
    }
    return store ?? null;
  }

  async take(): Promise<BudgetDecision> {
    const { name, limit, windowMs } = this.options;
    const now = (this.options.now ?? Date.now)();
    const windowIndex = Math.floor(now / windowMs);
    const resetInSeconds = Math.max(1, Math.ceil(((windowIndex + 1) * windowMs - now) / 1000));

    let used: number | null = null;
    let allowed = false;

    const store = this.store();
    if (store) {
      try {
        const key = budgetKey(name, windowMs, windowIndex);
        const count = await store.incr(key);
        // The expiry is set on the first increment and retried on later calls until it takes,
        // so one failed expire cannot leave a counter that never resets.
        if (count === 1) this.unexpired = key;
        if (this.unexpired === key) {
          await store.expire(key, resetInSeconds + 60);
          this.unexpired = null;
        }
        allowed = count <= limit;
        // A refused call must not keep using the shared window: give its count back, so the counter
        // stops at the limit instead of climbing on every refusal.
        if (!allowed && store.decr) await store.decr(key).catch(() => undefined);
        used = Math.min(count, limit);
      } catch (error) {
        if (this.storeFailureLoggedWindow !== windowIndex) {
          this.storeFailureLoggedWindow = windowIndex;
          log.warn(
            { limiter: name, err: error },
            `budget store unavailable for ${name}; counting in this process only`,
          );
        }
      }
    }

    if (used === null) {
      if (this.localWindow !== windowIndex) {
        this.localWindow = windowIndex;
        this.localUsed = 0;
      }
      allowed = this.localUsed < limit;
      if (allowed) this.localUsed += 1;
      used = this.localUsed;
    }

    const decision: BudgetDecision = {
      allowed,
      used,
      limit,
      left: Math.max(0, limit - used),
      resetInSeconds,
    };

    if (!allowed && this.loggedWindow !== windowIndex) {
      this.loggedWindow = windowIndex;
      log.warn(
        {
          limiter: name,
          used: decision.used,
          budgetLeft: decision.left,
          resetInSeconds: decision.resetInSeconds,
        },
        `budget ${name} refused a call: ${decision.used} of ${limit} used, ${decision.left} left, resets in ${decision.resetInSeconds}s`,
      );
    }
    return decision;
  }
}
