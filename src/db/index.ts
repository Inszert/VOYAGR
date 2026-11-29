import { getEnv } from '@/lib/env';
import { getLogger } from '@/lib/logger';
import { boundRepositories } from './bounded';
import { guardHomeRoutes } from './home-route-guard';
import { localFileAllowed, withLocalFile } from './local-file';
import { createMemoryRepositories } from './memory';
import { createPostgresRepositories } from './postgres';
import type { Repositories } from './repository';

/**
 * Repository factory.
 *
 * Selects a persistence backend from configuration. With `DATABASE_URL` unset -
 * still the default - this hands back in-memory repositories and no database
 * driver is ever loaded. With it set, the Postgres implementation is used and
 * nothing above this line changes, which was the point of the interface.
 *
 * The in-memory backend is a development and test backend, never a production
 * one: it loses everything when the process stops.
 */

const log = getLogger('db.factory');

/**
 * Cached on `globalThis`, not a plain module-level `let`.
 *
 * **Found the hard way, not assumed.** A plain top-level `let` here is not
 * actually process-wide under Next.js's App Router: a Route Handler can be
 * compiled and run as a separate module instance from Server Components and
 * Server Actions, and each instance gets its *own* copy of a module-level
 * variable - the "repositories initialised" log line was observed firing a
 * second time for a single request, each time wiping `repositories` back to
 * `undefined` and handing a Route Handler a brand new, empty in-memory
 * store, while the account a Server Action had just created a moment
 * earlier lived in the first instance's store. Reproduced in both `next
 * dev` and the production Turbopack build. `globalThis` is the standard fix
 * for exactly this class of problem - it is the same reason Prisma's own
 * Next.js guide tells you to cache a client on `globalThis` rather than a
 * module-level variable. Harmless once `DATABASE_URL` is set, because then
 * the real state lives in Postgres, outside any Node module instance - this
 * only ever mattered for the in-memory backend, which is also exactly the
 * zero-configuration path this project's own quick start promotes.
 */
declare global {
  var __voyagrRepositories: Repositories | undefined;
  /** Set once the database proved unreachable and local mode switched to memory. */
  var __voyagrLocalFallback: boolean | undefined;
  var __voyagrDatabaseProbed: boolean | undefined;
}

/**
 * May this process run without a database?
 *
 * Anywhere but production, or when somebody said so by name. Production never
 * falls back: a store that is down must stay visible, not become a fresh empty
 * one that loses what is written to it.
 */
export function localFallbackAllowed(): boolean {
  const env = getEnv();
  return env.NODE_ENV !== 'production' || env.LOCAL_MODE;
}

/**
 * True when this process is running without a database on purpose: no
 * `DATABASE_URL`, or one that could not be reached, in a mode that allows it.
 * The pages say so, because prices here are fetched live and kept in memory.
 */
export function isLocalMemoryMode(): boolean {
  if (!localFallbackAllowed()) return false;
  return !getEnv().DATABASE_URL || globalThis.__voyagrLocalFallback === true;
}

/**
 * Reach the database once, so local mode can notice it is not there.
 *
 * A page that makes no repository call (an anonymous visitor) would otherwise
 * never find out. Local mode only, once per process, and a failure here is the
 * answer rather than an error: the bounded repositories switch to memory.
 */
export async function probeDatabaseOnce(): Promise<void> {
  if (globalThis.__voyagrDatabaseProbed || !localFallbackAllowed() || !getEnv().DATABASE_URL)
    return;
  globalThis.__voyagrDatabaseProbed = true;
  try {
    await getRepositories().preferences.find('00000000-0000-0000-0000-000000000000');
  } catch {
    // Not unreachable, just refused or malformed; nothing to learn from it.
  }
}

/**
 * The in-memory repositories, with a local file behind them in development only.
 *
 * Development without a database keeps what it fetched (Kiwi offers, hotel results) in
 * `.local-data/` so a restart does not lose it. Tests and production get plain memory: a test
 * never touches the disk, and production never writes a local file.
 */
function memoryRepositories(): Repositories {
  const memory = createMemoryRepositories();
  if (!localFileAllowed(getEnv())) return guardHomeRoutes(memory);
  const local = withLocalFile(memory);
  process.once('exit', () => local.flush());
  return guardHomeRoutes(local.repos);
}

export function getRepositories(): Repositories {
  if (!globalThis.__voyagrRepositories) {
    const env = getEnv();
    let built: Repositories;

    if (env.DATABASE_URL) {
      built = boundRepositories(guardHomeRoutes(createPostgresRepositories()), {
        timeoutMs: env.DB_QUERY_TIMEOUT_MS,
        ...(localFallbackAllowed()
          ? {
              fallback: () => {
                const memory = memoryRepositories();
                globalThis.__voyagrRepositories = memory;
                return memory;
              },
              onFallback: () => {
                globalThis.__voyagrLocalFallback = true;
                log.warn('The database is unreachable; local mode switched to in-memory storage.');
              },
            }
          : {}),
      });
    } else {
      built = memoryRepositories();
      // Said plainly on every boot. Silently running on memory in something
      // that looks like production is how data disappears without anyone
      // noticing until it matters.
      if (env.NODE_ENV === 'production') {
        log.error(
          'DATABASE_URL is not set in production; using in-memory storage, lost on restart.',
        );
      } else {
        log.warn('DATABASE_URL is not set; using in-memory storage, which is lost on restart.');
      }
    }

    log.info({ backend: built.backend }, 'repositories initialised');
    globalThis.__voyagrRepositories = built;
  }

  return globalThis.__voyagrRepositories;
}

/** Test helper - drops the cached repositories so each test starts clean. */
export function resetRepositories(): void {
  globalThis.__voyagrRepositories = undefined;
  globalThis.__voyagrLocalFallback = undefined;
  globalThis.__voyagrDatabaseProbed = undefined;
}

export { createMemoryRepositories } from './memory';
export { createPostgresRepositories } from './postgres';
export * from './repository';
export {
  checkDatabaseHealth,
  closePool,
  isDatabaseConfigured,
  query,
  withTransaction,
} from './client';
