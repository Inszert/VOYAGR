import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { money } from '@/core/money';

/*
 * The order of the Explore page: the best options come first, above the globe's slot and above the
 * filters and the explorer. Everything the page loads is stubbed; only the order is under test.
 */

vi.mock('next/navigation', () => ({
  redirect: () => {
    throw new Error('redirected');
  },
  useRouter: () => ({ push: () => undefined }),
  usePathname: () => '/explore',
  useSearchParams: () => new URLSearchParams(),
}));

const profile = {
  origins: ['KSC', 'BUD', 'VIE'],
  earliestDeparture: '2026-12-05',
  latestReturn: '2027-02-18',
  minNights: 4,
  maxNights: 14,
  passengers: 2,
  maxBudget: money(650000, 'EUR'),
  targetBudget: money(650000, 'EUR'),
};

vi.mock('@/discovery/load-stage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/discovery/load-stage')>()),
  loadStagePage: async () => ({
    values: {},
    today: '2026-11-29',
    signedIn: false,
    outcome: null,
    profile,
    filters: { origin: null, destination: null },
    errors: {},
    airports: [],
    dataSource: { selected: 'api', configured: 'api', effective: 'api', switchEnabled: false },
    notice: null,
    unpriced: false,
    localMode: false,
    updatedAgeMs: null,
    provenance: 'live',
    sources: [],
    season: { date: '2026-12-05' },
    navigation: { path: '/explore', query: '' },
    carry: {},
    mode: 'price',
    awaitingCountry: false,
    countryPrices: [],
    assumptions: null,
    pricesLoading: false,
    stage: {
      cards: [],
      chips: [],
      originPoints: [],
      routes: [],
      pointsGeoJson: { type: 'FeatureCollection', features: [] },
      points: [],
      country: null,
      countryCounts: {},
      countryDestinations: [],
      regionsUrl: '',
      regionSummary: null,
    },
    clearCountryHref: () => '/explore',
    modeHref: () => '/explore',
  }),
}));

vi.mock('@/search/best-options-runtime', () => ({
  bestOptionsAvailable: () => true,
  loadStoredBestOptionsForPage: async () => null,
  loadBestOptionsForPage: async () => ({
    candidates: [
      {
        origin: 'VIE',
        destination: 'MLA',
        departureDate: '2026-12-08',
        returnDate: '2026-12-13',
        nights: 5,
        stops: 0,
        total: money(16600, 'EUR'),
        travellers: 2,
        transferIncluded: false,
        observedAt: '2026-11-29T10:00:00.000Z',
        providerId: 'kiwi-mcp',
      },
    ],
    pairs: [
      { origin: 'VIE', destination: 'MLA' },
      { origin: 'KSC', destination: 'MLA' },
    ],
    coverage: {},
    now: Date.parse('2026-11-29T12:00:00.000Z'),
    summary: '1 of 2 combinations checked, 1 waiting for a price check.',
  }),
}));

vi.mock('@/providers/imagery', () => ({ resolveImagery: async () => new Map() }));
vi.mock('@/components/search/explore-search-form', () => ({
  ExploreSearchForm: () => <form aria-label="Change this search" />,
}));
vi.mock('@/components/search/part-weights', () => ({
  PartWeightsControl: () => <div data-testid="filters" />,
}));
vi.mock('@/components/search/search-preferences', () => ({ SearchPreferences: () => null }));
vi.mock('@/components/discovery/stage-sync', () => ({ StageSync: () => null }));
vi.mock('@/components/discovery/stage-status', () => ({ StageStatus: () => null }));
vi.mock('@/components/discovery/stage-controls', () => ({ StageControls: () => null }));
vi.mock('@/components/discovery/destination-rail', () => ({
  DestinationRail: () => <div data-testid="rail" />,
}));
vi.mock('@/db', () => ({ getRepositories: () => ({}) }));
vi.mock('@/auth/current-user', () => ({ getCurrentUser: async () => null }));

import ExplorePage from './page';

describe('the Explore page order', () => {
  it('puts the best options before the globe and before the filters', async () => {
    const tree = await ExplorePage({
      searchParams: Promise.resolve({
        origins: 'KSC,BUD,VIE',
        destinations: 'AYT,MLA,SPU',
        earliestDeparture: '2026-12-05',
        latestReturn: '2027-02-18',
      }),
    });
    const html = renderToStaticMarkup(tree);

    const best = html.indexOf('Best options');
    const globe = html.indexOf('data-stage-slot="explorer"');
    const filters = html.indexOf('data-testid="filters"');

    expect(best).toBeGreaterThan(-1);
    expect(globe).toBeGreaterThan(-1);
    expect(filters).toBeGreaterThan(-1);
    expect(best).toBeLessThan(globe);
    expect(best).toBeLessThan(filters);
    expect(html).toContain('1 of 2 combinations checked, 1 waiting for a price check.');
    // The pair nobody has priced is still listed, greyed, with the words.
    expect(html).toContain('no price yet, check once');
  });
});
