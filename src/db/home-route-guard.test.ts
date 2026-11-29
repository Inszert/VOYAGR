import { describe, expect, it } from 'vitest';
import { createMemoryRepositories } from './memory';
import { guardHomeRoutes } from './home-route-guard';

const at = '2027-01-10T12:00:00.000Z';
const row = (origin: string, destination: string) => ({
  origin,
  destination,
  departureDate: '2027-02-09',
  returnDate: '2027-02-13',
  adults: 2,
  currency: 'EUR',
  schemaVersion: 1,
  offers: [],
  observedAt: at,
});
const edge = (origin: string, destination: string) => ({
  origin,
  destination,
  carrier: 'FR',
  firstSeenAt: at,
  lastSeenAt: at,
});

describe('guardHomeRoutes', () => {
  it('writes a home offer row and skips a foreign one', async () => {
    const repos = guardHomeRoutes(createMemoryRepositories());
    await repos.kiwiOffers.put(row('KRK', 'AYT'));
    await repos.kiwiOffers.put(row('LIS', 'MLA'));
    expect(await repos.kiwiOffers.get(row('KRK', 'AYT'))).not.toBeNull();
    expect(await repos.kiwiOffers.get(row('LIS', 'MLA'))).toBeNull();
  });

  it('keeps only home edges', async () => {
    const repos = guardHomeRoutes(createMemoryRepositories());
    await repos.routeGraph.upsertEdges([
      edge('BUD', 'LIS'),
      edge('LIS', 'MLA'),
      edge('AYT', 'KSC'),
    ]);
    expect((await repos.routeGraph.destinationsFor('BUD')).length).toBe(1);
    expect(await repos.routeGraph.destinationsFor('LIS')).toEqual([]);
    expect((await repos.routeGraph.destinationsFor('AYT')).length).toBe(1);
  });

  it('keeps only home aggregates', async () => {
    const repos = guardHomeRoutes(createMemoryRepositories());
    const agg = (origin: string, destination: string) => ({
      origin,
      destination,
      month: '2027-02',
      currency: 'EUR',
      minMinor: 100,
      medianMinor: 120,
      sampleCount: 3,
      computedAt: at,
    });
    await repos.routeAggregates.write([agg('VIE', 'LIS'), agg('LIS', 'MLA')]);
    expect(await repos.routeAggregates.list('VIE', 'LIS')).toHaveLength(1);
    expect(await repos.routeAggregates.list('LIS', 'MLA')).toHaveLength(0);
  });
});
