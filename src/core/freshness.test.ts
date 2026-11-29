import { describe, expect, it } from 'vitest';
import {
  ageOf,
  checkedAgoLabel,
  DEFAULT_FRESHNESS,
  EXPLICIT_SEARCH_MAX_AGE_MS,
  FLIGHT_MAX_AGE_MS,
  liveCheckFailedLabel,
  storedOfferChoice,
  freshnessOf,
  instantOf,
  weakestFreshness,
} from './freshness';
import type { IsoDateTime } from './trip/types';

const NOW = Date.parse('2026-09-22T12:00:00Z');
const limits = { maxAgeMs: 30 * 60_000 };

const at = (value: string) => value as IsoDateTime;

describe('freshnessOf', () => {
  it('calls a recent observation fresh', () => {
    expect(freshnessOf(at('2026-09-22T11:45:00Z'), NOW, limits)).toBe('fresh');
  });

  it('calls a quote stale once the vendor says it has expired, however young', () => {
    expect(freshnessOf(at('2026-09-22T11:45:00Z'), NOW, limits, at('2026-09-22T11:55:00Z'))).toBe(
      'stale',
    );
  });

  it('keeps a young quote fresh while the vendor still stands behind it', () => {
    expect(freshnessOf(at('2026-09-22T11:45:00Z'), NOW, limits, at('2026-09-22T12:20:00Z'))).toBe(
      'fresh',
    );
  });

  it('never lets a vendor promise make an old observation fresh', () => {
    expect(freshnessOf(at('2026-09-22T06:00:00Z'), NOW, limits, at('2026-09-23T12:00:00Z'))).toBe(
      'stale',
    );
  });

  it('treats an unstated expiry as no information, not as expired', () => {
    expect(freshnessOf(at('2026-09-22T11:45:00Z'), NOW, limits, null)).toBe('fresh');
  });

  it('calls an observation past the limit stale', () => {
    expect(freshnessOf(at('2026-09-22T11:00:00Z'), NOW, limits)).toBe('stale');
  });

  it('treats the limit itself as still fresh', () => {
    expect(freshnessOf(at('2026-09-22T11:30:00Z'), NOW, limits)).toBe('fresh');
  });

  it('calls a missing timestamp unknown, never stale', () => {
    // Silence is its own case. Treating it as old is a claim we cannot
    // support, in exactly the way treating it as fresh would be.
    expect(freshnessOf(null, NOW, limits)).toBe('unknown');
    expect(freshnessOf(undefined, NOW, limits)).toBe('unknown');
    expect(freshnessOf(at(''), NOW, limits)).toBe('unknown');
  });

  it('calls an unparsable timestamp unknown rather than guessing at it', () => {
    expect(freshnessOf(at('last tuesday'), NOW, limits)).toBe('unknown');
    expect(freshnessOf(at('2026-13-45T99:00:00Z'), NOW, limits)).toBe('unknown');
  });

  it('allows small clock skew, so a vendor a few seconds ahead is still fresh', () => {
    expect(freshnessOf(at('2026-09-22T12:00:30Z'), NOW, limits)).toBe('fresh');
  });

  it('refuses a timestamp far in the future instead of calling it the freshest thing', () => {
    // An hour ahead is not skew, it is a bug or a mis-mapped timezone - and
    // the freshest-looking data would be the least trustworthy.
    expect(freshnessOf(at('2026-09-22T13:00:00Z'), NOW, limits)).toBe('unknown');
  });
});

describe('ageOf', () => {
  it('measures how old an observation is', () => {
    expect(ageOf(at('2026-09-22T11:00:00Z'), NOW)).toBe(60 * 60_000);
  });

  it('has no answer for an undated observation', () => {
    expect(ageOf(null, NOW)).toBeNull();
  });
});

describe('instantOf', () => {
  it('reads an instant and refuses anything that is not one', () => {
    expect(instantOf(at('2026-09-22T12:00:00Z'))).toBe(NOW);
    expect(instantOf(at('nonsense'))).toBeNull();
    expect(instantOf(null)).toBeNull();
  });
});

describe('weakestFreshness', () => {
  it('takes the weakest claim in the set', () => {
    // A trip is only as current as its stalest half.
    expect(weakestFreshness(['fresh', 'fresh'])).toBe('fresh');
    expect(weakestFreshness(['fresh', 'stale'])).toBe('stale');
    expect(weakestFreshness(['stale', 'unknown'])).toBe('unknown');
  });

  it('ranks unknown below stale', () => {
    // A figure we cannot date is a weaker claim than one we can date and
    // know to be old.
    expect(weakestFreshness(['unknown', 'stale', 'fresh'])).toBe('unknown');
  });

  it('calls an empty set fresh, because there is nothing old in it', () => {
    expect(weakestFreshness([])).toBe('fresh');
  });
});

describe('the 12-hour flight policy', () => {
  const flights = DEFAULT_FRESHNESS.flights;

  it('keeps a flight price fresh for 12 hours and stale after', () => {
    expect(freshnessOf(at('2026-09-22T00:30:00Z'), NOW, flights)).toBe('fresh');
    expect(freshnessOf(at('2026-09-21T23:59:00Z'), NOW, flights)).toBe('stale');
  });

  it('still reports an undated flight price as unknown, not stale', () => {
    expect(freshnessOf(null, NOW, flights)).toBe('unknown');
  });

  it('labels the age honestly', () => {
    expect(checkedAgoLabel(14 * 3_600_000 + 5 * 60_000)).toBe('checked 14 h ago');
    expect(checkedAgoLabel(20 * 60_000)).toBe('checked less than 1 h ago');
    expect(checkedAgoLabel(null)).toBe('check time unknown');
  });
});

describe('storedOfferChoice', () => {
  const HOUR = 3_600_000;
  it('uses a stored offer inside the window and asks for a live lookup outside it', () => {
    expect(storedOfferChoice(30 * 60_000, EXPLICIT_SEARCH_MAX_AGE_MS)).toBe('use_stored');
    expect(EXPLICIT_SEARCH_MAX_AGE_MS).toBe(12 * HOUR);
    expect(storedOfferChoice(HOUR, EXPLICIT_SEARCH_MAX_AGE_MS)).toBe('use_stored');
    expect(storedOfferChoice(11 * HOUR, EXPLICIT_SEARCH_MAX_AGE_MS)).toBe('use_stored');
    expect(storedOfferChoice(13 * HOUR, EXPLICIT_SEARCH_MAX_AGE_MS)).toBe('live_lookup');
    expect(storedOfferChoice(2 * HOUR, FLIGHT_MAX_AGE_MS)).toBe('use_stored');
    expect(storedOfferChoice(13 * HOUR, FLIGHT_MAX_AGE_MS)).toBe('live_lookup');
  });
  it('does not believe an unknown or future age', () => {
    expect(storedOfferChoice(null, FLIGHT_MAX_AGE_MS)).toBe('live_lookup');
    expect(storedOfferChoice(-HOUR, FLIGHT_MAX_AGE_MS)).toBe('live_lookup');
  });
  it('words a fallback with the age', () => {
    expect(liveCheckFailedLabel(6 * HOUR)).toBe('checked 6 h ago, live check did not finish');
  });
});
