import { describe, expect, it } from 'vitest';
import type { SourceAttribution } from '@/core/trip/provenance';
import { pinProvenance } from './pin-provenance';

const source = (
  part: SourceAttribution['part'],
  provenance: SourceAttribution['provenance'],
): SourceAttribution => ({ part, providerId: 'p', displayName: 'P', provenance });

describe('pinProvenance', () => {
  it('does not call a live flight price demo data because a hotel fixture dragged the page to mock', () => {
    const result = pinProvenance('mock', [source('flights', 'live'), source('hotels', 'mock')]);
    expect(result.word).toBe('live price, hotels are demo data');
    expect(result.showVisibly).toBe(false);
  });

  it('says stored for a price served from storage', () => {
    expect(pinProvenance('cached', [source('flights', 'cached')]).word).toBe('stored price');
  });

  it('says demo data, visibly, only where the flight itself came from a fixture', () => {
    const result = pinProvenance('mock', [source('flights', 'mock')]);
    expect(result).toEqual({ word: 'demo data', showVisibly: true });
  });

  it('never says live when nothing answered', () => {
    expect(pinProvenance('unavailable').word).toBe('price source unknown');
  });

  it('falls back to the combined provenance with no sources', () => {
    expect(pinProvenance('live').word).toBe('live price');
  });
});
