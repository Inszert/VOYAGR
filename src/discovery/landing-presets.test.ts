import { describe, expect, it } from 'vitest';
import { landingPresets } from './landing-presets';

const params = (query: string) => Object.fromEntries(new URLSearchParams(query));

describe('landingPresets', () => {
  const presets = landingPresets('2026-11-29', 'VIE', 'Vienna');

  it('offers exactly the three quick starts, the first named for the origin', () => {
    expect(presets.map((p) => p.label)).toEqual([
      'Cheapest week from Vienna',
      'Warm escape in winter',
      'Weekend city break',
    ]);
  });

  it('opens the form filled in rather than running a search', () => {
    for (const preset of presets) expect(params(preset.query).edit).toBe('1');
  });

  it('keeps the visitor origin and never departs in the past', () => {
    for (const preset of presets) {
      const values = params(preset.query);
      expect(values.origins).toBe('VIE');
      expect(values.departureDate! > '2026-11-29').toBe(true);
      expect(values.returnDate! > values.departureDate!).toBe(true);
    }
  });

  it('starts the weekend break on a Friday and keeps it to two or three nights', () => {
    const values = params(presets[2]!.query);
    const [y, m, d] = values.departureDate!.split('-').map(Number) as [number, number, number];
    expect(new Date(Date.UTC(y, m - 1, d)).getUTCDay()).toBe(5);
    expect(values.maxNights).toBe('3');
  });
});
