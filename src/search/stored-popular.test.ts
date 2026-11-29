import { describe, expect, it } from 'vitest';
import { createMemoryRepositories } from '@/db/memory';
import { toPopularNowCards } from '@/components/home/popular-now-data';
import { storeRealPairs } from './best-options-loader';
import { loadStoredPopular } from './stored-popular';
import { offerFor } from './stored-prices.fixture';

const OBSERVED = '2026-11-01T00:00:00.000Z';
const departure = offerFor('KSC', 'AYT', 1).outbound.segments[0]!.departsAt.slice(0, 10);

const DEFAULTS = {
  origins: 'KSC,BUD',
  earliestDeparture: departure,
  latestReturn: '2100-01-01',
  minNights: '1',
  passengers: '2',
  currency: 'EUR',
};

const hrefFor = (code: string, origin: string) => `/explore?origins=${origin}&destinations=${code}`;

describe('popular right now from stored rows', () => {
  it('builds cards, cheapest first, from the rows for the default origins, no snapshot needed', async () => {
    const repository = createMemoryRepositories().kiwiOffers;
    await storeRealPairs(repository, [offerFor('KSC', 'AYT', 30000)], 2, OBSERVED);
    await storeRealPairs(repository, [offerFor('BUD', 'MLA', 21000)], 2, OBSERVED);
    await storeRealPairs(repository, [offerFor('BUD', 'AYT', 28000)], 2, OBSERVED);

    const { inputs } = await loadStoredPopular(repository, DEFAULTS, {}, hrefFor);
    const cards = toPopularNowCards(inputs, 'cached', 2);

    expect(cards.map((c) => c.card.code)).toEqual(['MLA', 'AYT']);
    // The cheaper of the two origins for AYT, and it says which.
    expect(cards[1]!.origin?.code).toBe('BUD');
    expect(cards[1]!.card.href).toBe('/explore?origins=BUD&destinations=AYT');
    expect(cards[0]!.excludedNote).toContain('hotel');
  });

  it('has no cards when nothing is stored', async () => {
    const repository = createMemoryRepositories().kiwiOffers;
    const { inputs } = await loadStoredPopular(repository, DEFAULTS, {}, hrefFor);
    expect(inputs).toEqual([]);
    expect(toPopularNowCards(inputs, 'cached', 2)).toEqual([]);
  });
});
