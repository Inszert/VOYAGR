import { describe, expect, it } from 'vitest';
import { money } from '@/core/money';
import type { HomeCard } from './card-data';
import { stopsLabel, toPopularNowCards, type PopularNowInput } from './popular-now-data';

const card = (code: string): HomeCard => ({
  code,
  name: code,
  country: 'X',
  label: '',
  href: `/?destinations=${code}`,
  actionLabel: 'Show',
  aboutHref: '',
  reason: '',
  weather: null,
  bestScore: null,
  savings: null,
  image: null,
});

const input = (code: string, amount: number | null, stops: number | null = 0): PopularNowInput => ({
  card: card(code),
  total: amount === null ? null : money(amount, 'EUR'),
  stops,
  excluded: amount === 66100 ? ['hotel', 'transfer'] : [],
  tier: 'good_value',
});

describe('toPopularNowCards', () => {
  const inputs = [input('AYT', 66100), input('MLA', 40000), input('SPU', null)];

  it('orders by price, cheapest first, and drops a place with no price', () => {
    const cards = toPopularNowCards(inputs, 'cached', 2);
    expect(cards.map((c) => c.card.code)).toEqual(['MLA', 'AYT']);
  });

  it('shows the per-person and the group figure, and what is not included', () => {
    const [, ayt] = toPopularNowCards(inputs, 'cached', 2);
    expect(ayt!.perPerson).toContain('330.50');
    expect(ayt!.group).toContain('661.00');
    expect(ayt!.excludedNote).toBe('Not included: hotel, transfer');
  });

  it('gives a lone traveller one figure rather than the same one twice', () => {
    const [first] = toPopularNowCards(inputs, 'live', 1);
    expect(first!.group).toBeNull();
  });

  it('shows nothing from fixtures, a sandbox or an unknown source', () => {
    for (const provenance of ['mock', 'test', 'unavailable', 'estimated'] as const) {
      expect(toPopularNowCards(inputs, provenance, 2)).toEqual([]);
    }
  });

  it('words the stops', () => {
    expect(stopsLabel(0)).toBe('Direct');
    expect(stopsLabel(1)).toBe('1 stop');
    expect(stopsLabel(2)).toBe('2 stops');
    expect(stopsLabel(null)).toBe('Stops not stated');
  });
});

describe('demo data rule', () => {
  const inputs = [input('AYT', 66100), input('MLA', 40000)];

  it('shows nothing for fixture prices unless demo is allowed', () => {
    expect(toPopularNowCards(inputs, 'mock', 1)).toEqual([]);
    expect(toPopularNowCards(inputs, 'mock', 1, { allowDemo: false })).toEqual([]);
  });

  it('labels fixture prices "Demo data" where demo is allowed, and never labels real ones', () => {
    const demo = toPopularNowCards(inputs, 'mock', 1, { allowDemo: true });
    expect(demo.map((c) => c.demoLabel)).toEqual(['Demo data', 'Demo data']);
    const stored = toPopularNowCards(inputs, 'cached', 1, { allowDemo: true });
    expect(stored.map((c) => c.demoLabel)).toEqual([null, null]);
  });

  it('never lets an unknown source through, even where demo is allowed', () => {
    expect(toPopularNowCards(inputs, 'unavailable', 1, { allowDemo: true })).toEqual([]);
  });
});
