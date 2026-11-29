import type { DataProvenance, SourceAttribution } from '@/core/trip/provenance';
import { combineProvenance } from '@/core/trip/provenance';

/**
 * What a price pin on the globe says about where its figure came from.
 *
 * The page carries one combined provenance, and a combined value is the weakest of its parts: a
 * hotel fixture beside a real flight quote makes the whole page "mock". A pin must not inherit that.
 * The figure on a pin is led by the flights, so the word follows the flights source when there is
 * one, and any other part that is demo data is named separately rather than hidden or spread over
 * the flight. Demo is only ever said where a fixture really answered; live is only ever said where
 * a live provider did.
 */

const WORD: Record<DataProvenance, string> = {
  live: 'live price',
  cached: 'stored price',
  estimated: 'estimated price',
  historical: 'past price',
  typical: 'typical price',
  test: 'test data',
  indicative: 'indicative price',
  mock: 'demo data',
  'ai-generated': 'price',
  unavailable: 'price source unknown',
};

export interface PinProvenance {
  /** For a screen reader, always present: "stored price", or "demo data" and so on. */
  readonly word: string;
  /** True when the pin's own figure comes from a fixture or a sandbox: say so in sight. */
  readonly showVisibly: boolean;
}

export function pinProvenance(
  combined: DataProvenance,
  sources: readonly SourceAttribution[] = [],
): PinProvenance {
  const flights = sources.filter((source) => source.part === 'flights');
  const basis = flights.length > 0 ? combineProvenance(flights.map((s) => s.provenance)) : combined;

  const otherDemo = [
    ...new Set(
      sources
        .filter((source) => source.part !== 'flights' && source.provenance === 'mock')
        .map((source) => source.part),
    ),
  ];

  const word =
    otherDemo.length > 0 && basis !== 'mock'
      ? `${WORD[basis]}, ${otherDemo.join(' and ')} are demo data`
      : WORD[basis];

  return { word, showVisibly: basis === 'mock' || basis === 'test' };
}
