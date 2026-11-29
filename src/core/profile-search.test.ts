import { describe, expect, it } from 'vitest';
import { daysBetween, isIsoDate } from './dates';
import {
  expandExample,
  MAX_CONCRETE_SEARCHES,
  validateExample,
  type ExampleSearch,
} from './profile-search';

// The owner's example: BUD, KSC, VIE, BTS to anywhere, May to September, 5 +/- 3 and 10 +/- 3.
const owner: ExampleSearch = {
  origins: ['BUD', 'KSC', 'VIE', 'BTS'],
  destination: 'anywhere',
  firstMonth: '2026-05',
  lastMonth: '2026-09',
  tripLengths: [
    { centre: 5, tolerance: 3 },
    { centre: 10, tolerance: 3 },
  ],
};

function expand(e: ExampleSearch) {
  const r = expandExample(e);
  if (!r.ok) throw new Error(r.error.join('; '));
  return r.value;
}

describe('expandExample', () => {
  it('counts the owner example by hand', () => {
    // 1 May to 30 Sep 2026 = 31+30+31+31+30 = 153 days, offsets 0..152 step 7: floor(152/7)+1 = 22.
    // Nights 2..8 and 7..13 overlap on 7 and 8, so 2..13 = 12 distinct. 22 * 4 * 12 = 1056.
    const r = expand(owner);
    expect(r.total).toBe(1056);
    expect(r.searches).toHaveLength(200);
    expect(r.leftOut).toBe(856);
  });

  it('is uncapped when it is small', () => {
    // May 2026: offsets 0..30 step 7 = 5 dates (1, 8, 15, 22, 29). Nights 4..6 = 3. 15 searches.
    const r = expand({
      origins: ['BUD'],
      destination: ['AYT'],
      firstMonth: '2026-05',
      lastMonth: '2026-05',
      tripLengths: [{ centre: 5, tolerance: 1 }],
    });
    expect(r.total).toBe(15);
    expect(r.searches).toHaveLength(15);
    expect(r.leftOut).toBe(0);
    expect(r.searches[0]).toEqual({
      origin: 'BUD',
      destination: 'AYT',
      departureDate: '2026-05-01',
      returnDate: '2026-05-05',
      nights: 4,
    });
    expect(r.searches.at(-1)?.departureDate).toBe('2026-05-29');
  });

  it('never goes below 1 night', () => {
    const r = expand({
      origins: ['BUD'],
      destination: 'anywhere',
      firstMonth: '2026-05',
      lastMonth: '2026-05',
      tripLengths: [{ centre: 2, tolerance: 3 }],
      departureStepDays: 31,
    });
    expect(r.searches.map((s) => s.nights)).toEqual([1, 2, 3, 4, 5]);
  });

  it('multiplies by destinations and honours the step across a leap February', () => {
    // Feb 2028 has 29 days; step 14: offsets 0, 14, 28 = 3 dates. 3 * 2 origins * 2 destinations * 3 nights.
    const r = expand({
      origins: ['BUD', 'VIE'],
      destination: ['AYT', 'LIS'],
      firstMonth: '2028-02',
      lastMonth: '2028-02',
      tripLengths: [{ centre: 4, tolerance: 1 }],
      departureStepDays: 14,
    });
    expect(r.total).toBe(36);
    expect([...new Set(r.searches.map((s) => s.departureDate))]).toEqual([
      '2028-02-01',
      '2028-02-15',
      '2028-02-29',
    ]);
  });

  it('produces valid dates with the return exactly nights after departure', () => {
    for (const s of expand(owner).searches) {
      expect(isIsoDate(s.departureDate)).toBe(true);
      expect(isIsoDate(s.returnDate)).toBe(true);
      expect(daysBetween(s.departureDate, s.returnDate)).toBe(s.nights);
      expect(s.departureDate >= '2026-05-01' && s.departureDate <= '2026-09-30').toBe(true);
    }
  });

  it('is deterministic: same input, same order', () => {
    expect(expand(owner)).toEqual(expand(owner));
    const s = expand(owner).searches;
    expect(s[0]).toMatchObject({ origin: 'BUD', departureDate: '2026-05-01', nights: 2 });
    expect(s[1]).toMatchObject({ origin: 'BUD', nights: 3 });
  });

  it('caps at exactly the limit and reports the rest', () => {
    const r = expand(owner);
    expect(r.searches.length).toBe(MAX_CONCRETE_SEARCHES);
    expect(r.total - r.searches.length).toBe(r.leftOut);
  });
});

describe('validateExample', () => {
  it('accepts the owner example', () => {
    expect(validateExample(owner)).toEqual([]);
  });

  it('says why in words and never throws', () => {
    const bad = {
      origins: ['BUD', 'KSC', 'VIE', 'BTS', 'KRK', 'TAT'],
      destination: ['XX'],
      firstMonth: '2026-09',
      lastMonth: '2026-05',
      tripLengths: [{ centre: 5, tolerance: 0 }],
      departureStepDays: 0,
    } satisfies ExampleSearch;
    const reasons = validateExample(bad);
    expect(reasons).toContain('Use at most 5 places to leave from; this has 6.');
    expect(reasons).toContain('"XX" is not an airport code (three capital letters).');
    expect(reasons).toContain('The last month 2026-05 is before the first month 2026-09.');
    expect(reasons.some((r) => r.includes('tolerance of at least 1 day'))).toBe(true);
    expect(reasons.some((r) => r.includes('days between departures'))).toBe(true);
    expect(expandExample(bad).ok).toBe(false);
  });

  it('rejects a bad origin, a bad month, and an origin used as destination', () => {
    const reasons = validateExample({
      origins: ['bud', 'VIE'],
      destination: ['VIE'],
      firstMonth: '2026-13',
      lastMonth: '2026-05',
      tripLengths: [],
    });
    expect(reasons).toContain('"bud" is not an airport code (three capital letters).');
    expect(reasons).toContain('VIE is both a place to leave from and a destination.');
    expect(reasons).toContain('"2026-13" is not a month (YYYY-MM).');
    expect(reasons).toContain('Give at least one trip length.');
  });
});
