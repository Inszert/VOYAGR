import type { DataProvenance } from '@/core/trip/provenance';

/**
 * When the front page may fill an empty store with fixture ("Demo data") prices.
 *
 * Only on a developer's machine: not production, and no database in this run (local memory mode),
 * so the stored-price lists would otherwise be empty after every restart. Never in production,
 * whatever else is set. The prices that result carry `mock` provenance and are labelled "Demo data"
 * in words wherever they are shown; they are never dressed as stored or live.
 */
export function demoFallbackAllowed(input: {
  readonly nodeEnv: string | undefined;
  readonly localMemoryMode: boolean;
}): boolean {
  return input.nodeEnv !== 'production' && input.localMemoryMode;
}

/** The word a demo figure carries, for a list that shows it. */
export const DEMO_LABEL = 'Demo data';

/** Provenances that are fixtures or sandboxes: never real, shown only where demo is allowed. */
export function isDemoProvenance(provenance: DataProvenance): boolean {
  return provenance === 'mock' || provenance === 'test';
}
