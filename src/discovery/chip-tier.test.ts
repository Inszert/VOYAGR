import { describe, expect, it } from 'vitest';
import { money } from '@/core/money';
import { chipTiers } from './chip-tier';

describe('chipTiers', () => {
  it('names the lowest, the near-lowest and the rest', () => {
    const tiers = chipTiers([
      money(8300, 'EUR'),
      money(10100, 'EUR'),
      money(26000, 'EUR'),
      money(57700, 'EUR'),
    ]);
    expect(tiers).toEqual(['cheapest', 'good_value', 'good_value', 'expensive']);
  });

  it('gives a pin with no price no tier, and never compares across currencies', () => {
    expect(chipTiers([null, money(5000, 'EUR'), money(9000, 'USD')])).toEqual([
      null,
      'cheapest',
      'cheapest',
    ]);
  });
});
