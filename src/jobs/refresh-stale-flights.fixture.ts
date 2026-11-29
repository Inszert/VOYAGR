import type { KiwiOffersKey, KiwiOffersRepository, KiwiOffersRow } from '@/db/repository';

/** A tiny in-memory Kiwi offers store for the stale-refresh tests. */
export class MemoryKiwiOffersFixture implements KiwiOffersRepository {
  constructor(private readonly rows: Array<Omit<KiwiOffersRow, 'schemaVersion' | 'offers'>>) {}

  async get(_key: KiwiOffersKey): Promise<KiwiOffersRow | null> {
    return null;
  }
  async put(): Promise<void> {}
  async listForOrigins(): Promise<KiwiOffersRow[]> {
    return [];
  }
  async listDepartingBefore(): Promise<KiwiOffersRow[]> {
    return [];
  }
  async deleteDepartingBefore(): Promise<number> {
    return 0;
  }
  async listObservedBefore(cutoff: string): Promise<KiwiOffersRow[]> {
    return this.rows
      .filter((r) => Date.parse(r.observedAt) < Date.parse(cutoff))
      .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
      .map((r) => ({ ...r, schemaVersion: 1, offers: [] }));
  }
}
