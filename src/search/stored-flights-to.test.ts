import { describe, expect, it, vi } from 'vitest';
import { createMemoryRepositories } from '@/db/memory';
import { storeRealPairs } from './best-options-loader';
import { loadStoredFlightsTo } from './stored-flights-to';
import { offerFor } from './stored-prices.fixture';

const OBSERVED = '2026-11-01T00:00:00.000Z';
const departure = offerFor('KSC', 'MLA', 1).outbound.segments[0]!.departsAt.slice(0, 10);
const OPTIONS = {
  destination: 'MLA',
  origins: ['KSC', 'BUD'],
  earliestDeparture: departure,
  latestReturn: '2100-01-01',
  passengers: 1,
  currency: 'EUR',
  nowMs: Date.parse(OBSERVED) + 3 * 3_600_000,
};

describe('stored flights to one destination', () => {
  it('lists each stored pair for this place only, cheapest first, with the origin name and age', async () => {
    const repository = createMemoryRepositories().kiwiOffers;
    await storeRealPairs(repository, [offerFor('KSC', 'MLA', 15500)], 1, OBSERVED);
    await storeRealPairs(repository, [offerFor('BUD', 'MLA', 9900)], 1, OBSERVED);
    await storeRealPairs(repository, [offerFor('BUD', 'AYT', 100)], 1, OBSERVED);

    const rows = await loadStoredFlightsTo(repository, OPTIONS);

    expect(rows.map((r) => r.origin)).toEqual(['BUD', 'KSC']);
    expect(rows[0]!.price).toBe('€99');
    expect(rows[1]!.price).toBe('€155');
    expect(rows[1]!.originName).not.toBe('KSC');
    expect(rows[0]!.ageMs).toBe(3 * 3_600_000);
  });

  it('is empty when nothing is stored, and asks no provider (only the repository is read)', async () => {
    const repository = createMemoryRepositories().kiwiOffers;
    const list = vi.spyOn(repository, 'listForOrigins');
    expect(await loadStoredFlightsTo(repository, OPTIONS)).toEqual([]);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
