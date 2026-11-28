import { withDeadline } from '@/lib/deadline';
import { isAppError } from '@/lib/errors';
import type { Repositories } from './repository';

/**
 * Every repository call, with a deadline.
 *
 * A database that is slow or unreachable must be a named error the caller can
 * degrade on, not a page that waits for the driver's own timeout. A call that
 * does not answer in `timeoutMs` rejects with `DEPENDENCY_UNAVAILABLE`.
 *
 * In local mode only (the caller passes `fallback`), a call that finds the
 * database unreachable switches every later call to the fallback repositories
 * and runs this one there. That decision is the caller's; this file only
 * carries it out.
 */

export interface BoundedOptions {
  readonly timeoutMs: number;
  /** Builds the repositories to switch to when the database is unreachable. */
  readonly fallback?: () => Repositories;
  /** Called once, when a switch happens. */
  readonly onFallback?: () => void;
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/** What a driver says, without a code, when it could not get a connection at all. */
const UNREACHABLE_MESSAGE =
  /connection terminated|timeout exceeded when trying to connect|connect timeout|getaddrinfo|econnrefused|enotfound|ssl|server closed the connection|cannot use a pool after calling end/i;

function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** True for "the database could not be reached", false for a query that simply failed. */
export function isUnreachable(error: unknown): boolean {
  if (isAppError(error) && error.code === 'DEPENDENCY_UNAVAILABLE') return true;

  const seen = new Set<unknown>();
  const queue: unknown[] = [error];
  while (queue.length > 0 && seen.size < 8) {
    const current = queue.shift();
    if (seen.has(current) || typeof current !== 'object' || current === null) continue;
    seen.add(current);
    const code = codeOf(current);
    if (code && NETWORK_CODES.has(code)) return true;
    if (current instanceof Error && UNREACHABLE_MESSAGE.test(current.message)) return true;
    const { cause, errors } = current as { cause?: unknown; errors?: unknown };
    if (cause) queue.push(cause);
    if (Array.isArray(errors)) queue.push(...errors);
  }

  return false;
}

function isThenable(value: unknown): value is Promise<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export function boundRepositories(root: Repositories, options: BoundedOptions): Repositories {
  const state = { root };

  const walk = (path: readonly string[]): Record<string, unknown> =>
    path.reduce<Record<string, unknown>>(
      (node, key) => node[key] as Record<string, unknown>,
      state.root as unknown as Record<string, unknown>,
    );

  const call = (path: readonly string[], method: string, args: unknown[]): unknown => {
    const run = () => (walk(path)[method] as (...a: unknown[]) => unknown)(...args);
    const first = run();

    // Memory answers at once, and a switch is final: nothing left to bound.
    if (!isThenable(first) || state.root.backend === 'memory') return first;

    return withDeadline(first, options.timeoutMs, `repository ${path.join('.')}.${method}`).catch(
      (error: unknown) => {
        if (options.fallback && state.root.backend !== 'memory' && isUnreachable(error)) {
          state.root = options.fallback();
          options.onFallback?.();
          return run();
        }
        throw error;
      },
    );
  };

  const proxyAt = (path: readonly string[]): unknown =>
    new Proxy(
      {},
      {
        get(_target, property) {
          const node = walk(path);
          const value = (node as Record<string | symbol, unknown>)[property];
          if (typeof property === 'symbol') return value;
          if (typeof value === 'function') {
            return (...args: unknown[]) => call(path, property, args);
          }
          if (path.length === 0 && typeof value === 'object' && value !== null) {
            return proxyAt([property]);
          }
          return value;
        },
        has: (_target, property) => property in walk(path),
        ownKeys: () => Reflect.ownKeys(walk(path)),
        getOwnPropertyDescriptor: (_target, property) => {
          const descriptor = Reflect.getOwnPropertyDescriptor(walk(path), property);
          return descriptor ? { ...descriptor, configurable: true } : undefined;
        },
      },
    );

  return proxyAt([]) as Repositories;
}
