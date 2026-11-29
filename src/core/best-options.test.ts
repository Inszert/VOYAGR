import { describe, expect, it } from 'vitest';
import { money } from '@/core/money';
import {
  NO_PRICE_YET,
  perPersonOf,
  rankBestOptions,
  type BestOptionsSort,
  type PairRef,
  type PricedCandidate,
} from './best-options';

const NOW = Date.parse('2026-11-29T12:00:00.000Z');

function cand(over: Partial<PricedCandidate> & { amount?: number }): PricedCandidate {
  const { amount = 20000, ...rest } = over;
  return {
    origin: 'VIE',
    destination: 'AYT',
    departureDate: '2027-01-18',
    returnDate: '2027-01-25',
    nights: 7,
    stops: 0,
    total: money(amount, 'EUR'),
    travellers: 2,
    transferIncluded: false,
    observedAt: '2026-11-29T11:48:00.000Z',
    providerId: 'kiwi-mcp',
    ...rest,
  };
}

const rank = (
  candidates: PricedCandidate[],
  sort: BestOptionsSort = 'price',
  pairs: PairRef[] = [],
) => rankBestOptions({ candidates, pairs, sort, now: NOW });

describe('rankBestOptions', () => {
  it('returns one row per pair, represented by its cheapest trip, ordered by price', () => {
    const rows = rank([
      cand({ amount: 30000 }),
      cand({ amount: 26200 }),
      cand({ origin: 'KSC', destination: 'MLA', amount: 9000 }),
      cand({ origin: 'BUD', destination: 'MLA', amount: 12000 }),
    ]);
    expect(rows.map((r) => r.key)).toEqual(['KSC-MLA', 'BUD-MLA', 'VIE-AYT']);
    expect(rows[2]!.total).toEqual(money(26200, 'EUR'));
    expect(rows[2]!.candidateCount).toBe(2);
  });

  it('breaks ties by stops, date, then the pair, the same whatever the input order', () => {
    const input = [
      cand({ origin: 'BUD', destination: 'MLA', amount: 10000, stops: 1 }),
      cand({ origin: 'VIE', destination: 'MLA', amount: 10000, departureDate: '2027-02-01' }),
      cand({ origin: 'KSC', destination: 'MLA', amount: 10000, departureDate: '2027-01-05' }),
    ];
    const a = rank(input).map((r) => r.key);
    expect(a).toEqual(['KSC-MLA', 'VIE-MLA', 'BUD-MLA']);
    expect(rank([...input].reverse()).map((r) => r.key)).toEqual(a);
  });

  it('picks the representative trip inside a pair with a stable tie-break', () => {
    const rows = rank([
      cand({ amount: 10000, stops: 1, departureDate: '2027-01-02' }),
      cand({ amount: 10000, stops: 0, departureDate: '2027-01-09' }),
    ]);
    expect(rows[0]!.stops).toBe(0);
  });

  it('puts unpriced pairs after every priced row, labelled, never omitted', () => {
    const rows = rank([cand({ amount: 50000 })], 'price', [
      { origin: 'KSC', destination: 'AYT' },
      { origin: 'VIE', destination: 'AYT' },
      { origin: 'BUD', destination: 'MLA' },
    ]);
    expect(rows.map((r) => [r.key, r.priced])).toEqual([
      ['VIE-AYT', true],
      ['BUD-MLA', false],
      ['KSC-AYT', false],
    ]);
    const empty = rows[1]!;
    expect(empty.reason).toBe(NO_PRICE_YET);
    expect(empty.total).toBeNull();
    expect(empty.tier).toBeNull();
  });

  it('sorts by price per night, fewest stops and shortest trip', () => {
    const input = [
      cand({ origin: 'AAA', amount: 30000, nights: 14, stops: 2 }),
      cand({ origin: 'BBB', amount: 20000, nights: 4, stops: 0 }),
      cand({ origin: 'CCC', amount: 25000, nights: 10, stops: 1 }),
    ];
    expect(rank(input, 'price').map((r) => r.origin)).toEqual(['BBB', 'CCC', 'AAA']);
    expect(rank(input, 'value').map((r) => r.origin)).toEqual(['AAA', 'CCC', 'BBB']);
    expect(rank(input, 'stops').map((r) => r.origin)).toEqual(['BBB', 'CCC', 'AAA']);
    expect(rank(input, 'shortest').map((r) => r.origin)).toEqual(['BBB', 'CCC', 'AAA']);
  });

  it('keeps money as integer minor units and splits per person to a whole unit', () => {
    expect(perPersonOf(money(26201, 'EUR'), 2)).toEqual(money(13101, 'EUR'));
    expect(perPersonOf(money(26200, 'EUR'), 2).amount).toBe(13100);
    const row = rank([cand({ amount: 33333, travellers: 3 })])[0]!;
    expect(Number.isInteger(row.perPerson!.amount)).toBe(true);
    expect(row.perPerson!.amount).toBe(11111);
    expect(row.total!.amount).toBe(33333);
  });

  it('says flights only unless the transfer is really in the total', () => {
    expect(rank([cand({})])[0]!.reason).toBe('cheapest whole trip, flights only');
    expect(rank([cand({ transferIncluded: true })])[0]!.reason).toBe(
      'cheapest whole trip including the airport transfer',
    );
  });

  it('tiers rows from the spread, with a text label', () => {
    const rows = rank([
      cand({ origin: 'AAA', amount: 10000 }),
      cand({ origin: 'BBB', amount: 10900 }),
      cand({ origin: 'CCC', amount: 14000 }),
      cand({ origin: 'DDD', amount: 30000 }),
    ]);
    expect(rows.map((r) => r.tier)).toEqual(['cheapest', 'good_value', 'good_value', 'expensive']);
    expect(rows.map((r) => r.tierLabel)).toEqual([
      'Cheapest',
      'Good value',
      'Good value',
      'Expensive',
    ]);
  });

  it('computes age from the supplied clock and is deterministic', () => {
    const input = [cand({}), cand({ origin: 'KSC', observedAt: null })];
    expect(rank(input)).toEqual(rank(input));
    const rows = rank(input);
    expect(rows.find((r) => r.origin === 'VIE')!.ageMs).toBe(12 * 60_000);
    expect(rows.find((r) => r.origin === 'KSC')!.ageMs).toBeNull();
  });

  describe('connections', () => {
    it('drops trips with more than 3 stops and keeps exactly 3', () => {
      const rows = rank([
        cand({ amount: 10000, stops: 4 }),
        cand({ amount: 30000, stops: 3, departureDate: '2027-02-01' }),
      ]);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.total!.amount).toBe(30000);
      expect(rows[0]!.stops).toBe(3);
    });

    it('orders by price, then stops, then date', () => {
      const rows = rank([
        cand({ origin: 'A', amount: 20000, stops: 2, departureDate: '2027-01-01' }),
        cand({ origin: 'B', amount: 20000, stops: 1, departureDate: '2027-03-01' }),
        cand({ origin: 'C', amount: 20000, stops: 1, departureDate: '2027-02-01' }),
        cand({ origin: 'D', amount: 15000, stops: 3, departureDate: '2027-05-01' }),
      ]);
      expect(rows.map((r) => r.origin)).toEqual(['D', 'C', 'B', 'A']);
    });

    it('picks the pair representative by price, then stops, then date', () => {
      const rows = rank([
        cand({ amount: 20000, stops: 2, departureDate: '2027-01-01' }),
        cand({ amount: 20000, stops: 1, departureDate: '2027-03-01' }),
      ]);
      expect(rows[0]!.stops).toBe(1);
    });
  });
});
