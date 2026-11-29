import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The ten-destination limit belongs to the search form. A saved watch, the snapshot and a link
 * somebody built by hand open with every destination they carry.
 */

vi.mock('@/providers/request-source', () => ({
  getActiveDataSource: async () => ({
    selected: 'api',
    configured: 'api',
    effective: 'api',
    switchEnabled: false,
  }),
}));
vi.mock('@/auth/current-user', () => ({ getCurrentUser: async () => null }));
vi.mock('@/cache/request-refresh', () => ({ requestCacheRefresh: async () => undefined }));
vi.mock('@/search/visitor-search', () => ({
  recordVisitorSearchFromRequest: async () => undefined,
}));

const searched = vi.fn();
vi.mock('./live-search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./live-search')>()),
  liveSearch: async (request: { destinations: readonly string[] }) => {
    searched(request.destinations);
    return { ok: false, message: 'stub' };
  },
}));
vi.mock('./snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./snapshot')>()),
  getDiscoverySource: () => ({
    read: async () => ({ snapshot: null, pending: false, refreshWanted: false }),
  }),
}));

import { loadStagePage } from './load-stage';
import { PLACE_LIMIT_FIELD } from '@/search/place-list';

const TWELVE = ['AYT', 'MLA', 'SPU', 'LIS', 'BCN', 'ATH', 'CIA', 'FCO', 'NAP', 'PMI', 'FAO', 'DBV'];

const base = {
  origins: 'VIE',
  earliestDeparture: '2026-12-05',
  latestReturn: '2027-02-18',
  minNights: '4',
  maxNights: '14',
  passengers: '2',
  currency: 'EUR',
  maxBudget: '6500',
  targetBudget: '6500',
};

describe('the destination limit on a stage page', () => {
  beforeEach(() => searched.mockClear());

  it('opens a link with more than ten destinations with all of them and no limit message', async () => {
    const page = await loadStagePage({ ...base, destinations: TWELVE.join(',') }, '/explore');

    expect(page.errors.destinations).toBeUndefined();
    expect(searched).toHaveBeenCalledTimes(1);
    expect(searched.mock.calls[0]?.[0]).toHaveLength(12);
  });

  it('opens a saved-watch link the same way', async () => {
    // The watch list builds its link from the saved profile, with ", " between places and no marker.
    const query = Object.fromEntries(
      new URLSearchParams({
        ...base,
        destinations: TWELVE.join(', '),
        travelStyle: 'balanced',
        optimisationMode: 'best_value',
      }),
    );

    const page = await loadStagePage(query, '/explore');

    expect(page.errors.destinations).toBeUndefined();
    expect(searched.mock.calls[0]?.[0]).toHaveLength(12);
  });

  it('still holds what the search form submits to ten', async () => {
    const page = await loadStagePage(
      { ...base, destinations: TWELVE.join(','), [PLACE_LIMIT_FIELD]: '1' },
      '/explore',
    );

    expect(page.errors.destinations).toBe('You can add up to 10 destinations.');
    expect(searched).not.toHaveBeenCalled();
  });
});
