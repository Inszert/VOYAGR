import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { getLogger } from '@/lib/logger';
import type {
  KiwiOffersRow,
  LiteApiFlightsRow,
  LiteApiHotelRow,
  LiteApiRatesRow,
  Repositories,
} from './repository';

/**
 * Local save: what the app fetched, kept in a file so a restart does not lose it.
 *
 * Local mode only (no `DATABASE_URL`, development, never production and never a test): the memory
 * store is wrapped so that every Kiwi offers row and every LiteAPI hotel, rate and flight row it
 * is given is also written to `.local-data/fetched.json`, and that file is replayed into the
 * memory store when it is built. Each row keeps the time it was fetched (`observedAt`,
 * `fetchedAt`); nothing is invented, estimated or demo data.
 *
 * Append-only: a row replaces an older row with the same key, and nothing is ever removed from the
 * file, even when the memory store lets an old row expire. Production never reaches this module,
 * so it never writes a local file.
 */

const log = getLogger('db.local-file');

export const LOCAL_DATA_DIR = '.local-data';
export const LOCAL_DATA_FILE = 'fetched.json';
const FORMAT_VERSION = 1;

interface FileShape {
  readonly version: number;
  readonly kiwiOffers: KiwiOffersRow[];
  readonly liteapiRates: LiteApiRatesRow[];
  readonly liteapiHotels: LiteApiHotelRow[];
  readonly liteapiFlights: LiteApiFlightsRow[];
}

export interface LocalFileHandle {
  readonly repos: Repositories;
  /** Write now what is waiting for the debounce. Tests and shutdown use it. */
  flush(): void;
}

/** May this process keep a local file? Development without a database, nothing else. */
export function localFileAllowed(env: {
  readonly NODE_ENV: string;
  readonly DATABASE_URL?: string | undefined;
}): boolean {
  return env.NODE_ENV === 'development' && !env.DATABASE_URL;
}

function rowsOf<T>(value: unknown): T[] {
  return Array.isArray(value)
    ? (value.filter((row) => typeof row === 'object' && row !== null) as T[])
    : [];
}

function readFile(path: string): FileShape {
  const empty: FileShape = {
    version: FORMAT_VERSION,
    kiwiOffers: [],
    liteapiRates: [],
    liteapiHotels: [],
    liteapiFlights: [],
  };
  if (!existsSync(path)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    if (parsed.version !== FORMAT_VERSION) throw new Error('unknown file version');
    return {
      version: FORMAT_VERSION,
      kiwiOffers: rowsOf<KiwiOffersRow>(parsed.kiwiOffers),
      liteapiRates: rowsOf<LiteApiRatesRow>(parsed.liteapiRates),
      liteapiHotels: rowsOf<LiteApiHotelRow>(parsed.liteapiHotels),
      liteapiFlights: rowsOf<LiteApiFlightsRow>(parsed.liteapiFlights),
    };
  } catch (error) {
    // Keep the unreadable file for the owner to look at; start from nothing without deleting it.
    log.warn(
      { err: error },
      'the local data file could not be read; keeping a copy, starting empty',
    );
    try {
      copyFileSync(path, `${path}.unreadable`);
    } catch {
      // Nothing more can be done about a copy that fails.
    }
    return empty;
  }
}

/** A row's identity: everything except what was fetched and when. */
function identity(row: object, payload: readonly string[]): string {
  const entries = Object.entries(row)
    .filter(([key]) => !payload.includes(key))
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

const KIWI_PAYLOAD = ['offers', 'observedAt', 'schemaVersion'] as const;
const RATES_PAYLOAD = ['rates', 'observedAt', 'expiresAt', 'schemaVersion', 'runId'] as const;
const FLIGHTS_PAYLOAD = ['offers', 'observedAt', 'expiresAt', 'schemaVersion', 'runId'] as const;

export function withLocalFile(
  inner: Repositories,
  options: { readonly dir?: string; readonly debounceMs?: number } = {},
): LocalFileHandle {
  const dir = options.dir ?? join(process.cwd(), LOCAL_DATA_DIR);
  const path = join(dir, LOCAL_DATA_FILE);
  const loaded = readFile(path);

  const kiwi = new Map(loaded.kiwiOffers.map((r) => [identity(r, KIWI_PAYLOAD), r]));
  const rates = new Map(loaded.liteapiRates.map((r) => [identity(r, RATES_PAYLOAD), r]));
  const hotels = new Map(loaded.liteapiHotels.map((r) => [r.hotelId, r]));
  const flights = new Map(loaded.liteapiFlights.map((r) => [identity(r, FLIGHTS_PAYLOAD), r]));

  // Replay into the memory store: its puts take effect synchronously.
  for (const row of kiwi.values()) void inner.kiwiOffers.put(row);
  for (const row of rates.values()) void inner.liteapiSnapshot.putRates(row);
  for (const row of flights.values()) void inner.liteapiSnapshot.putFlights(row);
  if (hotels.size > 0) void inner.liteapiSnapshot.putHotels([...hotels.values()]);

  let timer: ReturnType<typeof setTimeout> | null = null;

  const writeNow = (): void => {
    timer = null;
    const body: FileShape = {
      version: FORMAT_VERSION,
      kiwiOffers: [...kiwi.values()],
      liteapiRates: [...rates.values()],
      liteapiHotels: [...hotels.values()],
      liteapiFlights: [...flights.values()],
    };
    try {
      mkdirSync(dirname(path), { recursive: true });
      const temp = `${path}.tmp`;
      writeFileSync(temp, JSON.stringify(body));
      renameSync(temp, path);
    } catch (error) {
      log.warn({ err: error }, 'the local data file could not be written');
    }
  };

  const schedule = (): void => {
    if (timer) return;
    timer = setTimeout(writeNow, options.debounceMs ?? 250);
    timer.unref?.();
  };

  const repos: Repositories = {
    ...inner,
    kiwiOffers: {
      get: (key) => inner.kiwiOffers.get(key),
      listForOrigins: (query) => inner.kiwiOffers.listForOrigins(query),
      listDepartingBefore: (day) => inner.kiwiOffers.listDepartingBefore(day),
      listObservedBefore: (cutoff) => inner.kiwiOffers.listObservedBefore(cutoff),
      // The nightly cleanup deletes from memory; the file keeps what was fetched.
      deleteDepartingBefore: (day) => inner.kiwiOffers.deleteDepartingBefore(day),
      put: async (row) => {
        await inner.kiwiOffers.put(row);
        kiwi.set(identity(row, KIWI_PAYLOAD), structuredClone(row));
        schedule();
      },
    },
    liteapiSnapshot: {
      getRates: (key) => inner.liteapiSnapshot.getRates(key),
      recentRates: (input) => inner.liteapiSnapshot.recentRates(input),
      getHotels: (code) => inner.liteapiSnapshot.getHotels(code),
      getFlights: (key) => inner.liteapiSnapshot.getFlights(key),
      startRun: (input) => inner.liteapiSnapshot.startRun(input),
      finishRun: (id, result) => inner.liteapiSnapshot.finishRun(id, result),
      latestRun: (job) => inner.liteapiSnapshot.latestRun(job),
      callsSince: (since, job) => inner.liteapiSnapshot.callsSince(since, job),
      putRates: async (row) => {
        await inner.liteapiSnapshot.putRates(row);
        rates.set(identity(row, RATES_PAYLOAD), structuredClone(row));
        schedule();
      },
      putFlights: async (row) => {
        await inner.liteapiSnapshot.putFlights(row);
        flights.set(identity(row, FLIGHTS_PAYLOAD), structuredClone(row));
        schedule();
      },
      putHotels: async (rows) => {
        await inner.liteapiSnapshot.putHotels(rows);
        for (const row of rows) hotels.set(row.hotelId, structuredClone(row));
        schedule();
      },
    },
  };

  return {
    repos,
    flush: () => {
      if (timer) {
        clearTimeout(timer);
        writeNow();
      }
    },
  };
}
