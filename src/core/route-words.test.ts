import { describe, expect, it } from 'vitest';
import { describeRoute, LIVE_TEXT, STORED_TEXT } from './route-words';

const names = { KSC: 'Košice', AYT: 'Antalya', DLM: 'Dalaman', JFK: 'New York' };

describe('describeRoute', () => {
  it('a home origin is a round trip and marked stored', () => {
    const r = describeRoute({ origin: 'KSC', destination: 'AYT', returnFrom: 'AYT', names });
    expect(r.route).toBe('Košice (KSC) → Antalya (AYT) · back from Antalya (AYT)');
    expect(r.storage).toBe('stored');
    expect(r.storageText).toBe(STORED_TEXT);
  });
  it('a non-home origin says live, not stored', () => {
    const r = describeRoute({ origin: 'JFK', destination: 'AYT', returnFrom: 'AYT', names });
    expect(r.storage).toBe('live');
    expect(r.storageText).toBe(LIVE_TEXT);
    expect(r.storageText).toContain('not stored');
  });
  it('names the real return airport when it differs', () => {
    const r = describeRoute({ origin: 'bud', destination: 'AYT', returnFrom: 'DLM', names });
    expect(r.route).toBe('BUD → Antalya (AYT) · back from Dalaman (DLM)');
  });
  it('a one-way fare has no return', () => {
    const r = describeRoute({ origin: 'KSC', destination: 'AYT', oneWay: true, names });
    expect(r.route).toBe('Košice (KSC) → Antalya (AYT) · one way, no return');
  });
  it('a missing return airport is said, never invented', () => {
    for (const returnFrom of [undefined, null, '  ']) {
      const r = describeRoute({ origin: 'KSC', destination: 'AYT', returnFrom, names });
      expect(r.route).toBe('Košice (KSC) → Antalya (AYT) · return airport not stated');
      expect(r.route).not.toContain('back from');
    }
  });
});
