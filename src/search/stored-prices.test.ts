import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { MemoryCacheStore } from '@/cache/memory';
import { createMemoryRepositories } from '@/db/memory';
import type { FlightOffer } from '@/core/trip/types';
import { createLimiter } from '@/lib/concurrency';
import { mapReturnItinerary, parseSearchFlight } from '@/providers/flights/kiwi-mcp';
import type { McpClient } from '@/providers/mcp/client';
import { err } from '@/lib/result';
import { AppError } from '@/lib/errors';
import { storeRealPairs } from './best-options-loader';
import { countryPricesFromOffers, loadCountryPrices, storedCountryOffers } from './country-prices';
import { loadStoredCandidates } from './stored-prices';

const FIXTURE = readFileSync(
  fileURLToPath(
    new URL('../providers/mcp/fixtures/kiwi-search-flight-vie-ayt-return.raw.txt', import.meta.url),
  ),
  'utf8',
);

type Writable<T> = { -readonly [K in keyof T]: Writable<T[K]> };

/** The fixture's offer, moved to another origin and destination at a price of our choosing. */
export function offerFor(origin: string, destination: string, amount: number): FlightOffer {
  const parsed = parseSearchFlight<FlightOffer>(
    FIXTURE,
    '2026-11-01T00:00:00.000Z',
    mapReturnItinerary,
  );
  if ('failed' in parsed) throw new Error('fixture unusable');
  const offer = structuredClone(parsed.items[0]!) as Writable<FlightOffer>;
  offer.outbound.segments[0]!.origin = origin;
  offer.outbound.segments[offer.outbound.segments.length - 1]!.destination = destination;
  offer.inbound.segments[0]!.origin = destination;
  offer.inbound.segments[offer.inbound.segments.length - 1]!.destination = origin;
  offer.price.amount = amount;
  return offer;
}

const OBSERVED = '2026-11-01T00:00:00.000Z';
const first = offerFor('KSC', 'AYT', 30000);
const departure = first.outbound.segments[0]!.departsAt.slice(0, 10);

const REQUEST = {
  origins: ['KSC', 'BUD'],
  earliestDeparture: departure,
  latestReturn: '2100-01-01',
  minNights: 1,
  maxNights: 30,
  passengers: 2,
  currency: first.price.currency,
};

async function seeded() {
  const repository = createMemoryRepositories().kiwiOffers;
  await storeRealPairs(repository, [offerFor('KSC', 'AYT', 30000)], 2, OBSERVED);
  await storeRealPairs(repository, [offerFor('KSC', 'MLA', 21000)], 2, OBSERVED);
  return repository;
}

describe('stored prices', () => {
  it('turns stored rows back into candidates read from the offers', async () => {
    const found = await loadStoredCandidates(await seeded(), REQUEST);
    expect(found.map((c) => `${c.origin}-${c.destination}`).sort()).toEqual(['KSC-AYT', 'KSC-MLA']);
  });

  it('skips a row it cannot read and one outside the window', async () => {
    const repository = await seeded();
    await repository.put({
      origin: 'KSC',
      destination: 'XXX',
      departureDate: departure,
      returnDate: '2100-01-02',
      adults: 2,
      currency: REQUEST.currency,
      schemaVersion: 1,
      offers: [{ nonsense: true }, null, 'text'],
      observedAt: OBSERVED,
    });
    expect(
      await loadStoredCandidates(await seeded(), { ...REQUEST, latestReturn: '2000-01-01' }),
    ).toEqual([]);
    expect(await loadStoredCandidates(repository, REQUEST)).toHaveLength(2);
  });

  it('lists Turkey and Malta, cheapest first, with zero provider calls', async () => {
    const repository = await seeded();
    const callTool = vi.fn();
    const offers = await storedCountryOffers(repository, REQUEST);

    const rows = countryPricesFromOffers(offers);
    expect(rows.map((r) => r.country)).toEqual(['MT', 'TR']);
    expect(callTool).not.toHaveBeenCalled();
  });

  it('asks live only for the countries storage does not cover', async () => {
    const repository = await seeded();
    const callTool = vi.fn(async (_name: string, _args: Record<string, unknown>) =>
      err(new AppError('PROVIDER_ERROR', 'down')),
    );
    const client = { callTool, close: async () => undefined } as unknown as McpClient;
    const loaded = await loadCountryPrices(REQUEST, {
      client,
      cache: new MemoryCacheStore(),
      repository,
      limiter: createLimiter(2),
      budgetMs: 200,
    });
    // The live checks failed, and the two stored countries are still listed.
    expect(loaded.countries.map((r) => r.country)).toEqual(['MT', 'TR']);
    expect(callTool).toHaveBeenCalled();
    for (const call of callTool.mock.calls as unknown as [string, { flyTo: string }][]) {
      const places = call[1].flyTo.split(',');
      expect(places).not.toContain('AYT');
      expect(places).not.toContain('MLA');
    }
  });
});
