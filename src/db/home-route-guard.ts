import { isHomeRoute } from '@/core/home-airports';
import type { Repositories } from './repository';

/**
 * Only home-airport routes are persisted (docs/autonomous-run/DECISIONS.md). Every write of a
 * flight offer row, route graph edge or route aggregate passes here; a route with no home
 * airport at either end is silently not written, and reads are untouched. Existing rows are
 * never deleted.
 */
export function guardHomeRoutes(repos: Repositories): Repositories {
  const { kiwiOffers, routeGraph, routeAggregates } = repos;
  return {
    ...repos,
    kiwiOffers: {
      get: (key) => kiwiOffers.get(key),
      put: async (row) => {
        if (isHomeRoute(row.origin, row.destination)) await kiwiOffers.put(row);
      },
      listForOrigins: (query) => kiwiOffers.listForOrigins(query),
      listDepartingBefore: (day) => kiwiOffers.listDepartingBefore(day),
      listObservedBefore: (cutoff) => kiwiOffers.listObservedBefore(cutoff),
      deleteDepartingBefore: (day) => kiwiOffers.deleteDepartingBefore(day),
    },
    routeGraph: {
      destinationsFor: (origin) => routeGraph.destinationsFor(origin),
      upsertEdges: async (edges) => {
        const kept = edges.filter((e) => isHomeRoute(e.origin, e.destination));
        if (kept.length > 0) await routeGraph.upsertEdges(kept);
      },
    },
    routeAggregates: {
      list: (origin, destination) => routeAggregates.list(origin, destination),
      write: async (aggregates) => {
        const kept = aggregates.filter((a) => isHomeRoute(a.origin, a.destination));
        if (kept.length > 0) await routeAggregates.write(kept);
      },
    },
  };
}
