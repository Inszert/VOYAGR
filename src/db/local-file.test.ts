import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localFileAllowed, withLocalFile } from './local-file';
import { createMemoryRepositories } from './memory';
import type { KiwiOffersRow, LiteApiHotelRow } from './repository';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'voyagr-local-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const kiwiRow: KiwiOffersRow = {
  origin: 'BUD',
  destination: 'AYT',
  departureDate: '2026-12-10',
  returnDate: '2026-12-17',
  adults: 2,
  currency: 'EUR',
  schemaVersion: 1,
  offers: [{ price: { amount: 36500, currency: 'EUR' } }],
  observedAt: '2026-11-29T10:00:00.000Z',
};

const hotel: LiteApiHotelRow = {
  hotelId: 'lp123',
  destinationCode: 'AYT',
  content: { name: 'Sea View' },
  fetchedAt: '2026-11-29T10:05:00.000Z',
  expiresAt: '2099-01-01T00:00:00.000Z',
};

describe('localFileAllowed', () => {
  it('is for development without a database, nothing else', () => {
    expect(localFileAllowed({ NODE_ENV: 'development' })).toBe(true);
    expect(localFileAllowed({ NODE_ENV: 'development', DATABASE_URL: 'postgres://x' })).toBe(false);
    expect(localFileAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(localFileAllowed({ NODE_ENV: 'test' })).toBe(false);
  });
});

describe('withLocalFile', () => {
  it('writes what was fetched, with its fetch time, and a restart finds it again', async () => {
    const first = withLocalFile(createMemoryRepositories(), { dir });
    await first.repos.kiwiOffers.put(kiwiRow);
    await first.repos.liteapiSnapshot.putHotels([hotel]);
    first.flush();

    const onDisk = JSON.parse(readFileSync(join(dir, 'fetched.json'), 'utf8'));
    expect(onDisk.kiwiOffers[0].observedAt).toBe('2026-11-29T10:00:00.000Z');
    expect(onDisk.liteapiHotels[0].fetchedAt).toBe('2026-11-29T10:05:00.000Z');

    // A new process: fresh memory, same folder.
    const second = withLocalFile(createMemoryRepositories(), { dir });
    const { observedAt, offers } = (await second.repos.kiwiOffers.get(kiwiRow)) as KiwiOffersRow;
    expect(observedAt).toBe(kiwiRow.observedAt);
    expect(offers).toEqual(kiwiRow.offers);
    expect(await second.repos.liteapiSnapshot.getHotels('AYT')).toEqual([hotel]);
  });

  it('keeps one row per key: a newer fetch replaces the older, nothing piles up', async () => {
    const first = withLocalFile(createMemoryRepositories(), { dir });
    await first.repos.kiwiOffers.put(kiwiRow);
    await first.repos.kiwiOffers.put({ ...kiwiRow, observedAt: '2026-11-30T08:00:00.000Z' });
    first.flush();
    const onDisk = JSON.parse(readFileSync(join(dir, 'fetched.json'), 'utf8'));
    expect(onDisk.kiwiOffers).toHaveLength(1);
    expect(onDisk.kiwiOffers[0].observedAt).toBe('2026-11-30T08:00:00.000Z');
  });

  it('never removes a row from the file when the memory store drops it', async () => {
    const first = withLocalFile(createMemoryRepositories(), { dir });
    await first.repos.kiwiOffers.put(kiwiRow);
    await first.repos.kiwiOffers.deleteDepartingBefore('2027-01-01');
    await first.repos.kiwiOffers.put({ ...kiwiRow, destination: 'MLA' });
    first.flush();
    const onDisk = JSON.parse(readFileSync(join(dir, 'fetched.json'), 'utf8'));
    expect(onDisk.kiwiOffers.map((r: KiwiOffersRow) => r.destination).sort()).toEqual([
      'AYT',
      'MLA',
    ]);
  });

  it('starts empty from an unreadable file and keeps a copy of it', async () => {
    writeFileSync(join(dir, 'fetched.json'), '{ not json');
    const handle = withLocalFile(createMemoryRepositories(), { dir });
    expect(await handle.repos.kiwiOffers.get(kiwiRow)).toBeNull();
    expect(existsSync(join(dir, 'fetched.json.unreadable'))).toBe(true);
  });

  it('writes no file until something is fetched', () => {
    const handle = withLocalFile(createMemoryRepositories(), { dir });
    handle.flush();
    expect(existsSync(join(dir, 'fetched.json'))).toBe(false);
  });
});
