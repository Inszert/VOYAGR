import { describe, expect, it } from 'vitest';
import { daysBetween, isAfter } from '@/core/dates';
import { searchFormDefaults } from './form-defaults';

describe('searchFormDefaults', () => {
  // Owner decision, until changed: the whole of August 2027 (see form-defaults.ts).
  it('defaults to the whole of August 2027, whatever today is', () => {
    for (const today of ['2026-11-15', '2027-02-20']) {
      const d = searchFormDefaults(today);
      expect(d.departureDate).toBe('2027-08-01');
      expect(d.earliestDeparture).toBe('2027-08-01');
      expect(d.latestReturn).toBe('2027-08-31');
    }
  });

  it('keeps the trip and the window internally consistent', () => {
    const d = searchFormDefaults('2026-11-15');
    expect(daysBetween(d.departureDate!, d.returnDate!)).toBe(7);
    expect(isAfter(d.latestReturn!, d.returnDate!)).toBe(true);
  });

  it('keeps the non-date defaults', () => {
    const d = searchFormDefaults('2026-11-15');
    expect(d).toMatchObject({ origins: 'KSC,BUD', currency: 'EUR', passengers: '1' });
  });

  it('refuses a malformed today rather than guessing one', () => {
    expect(() => searchFormDefaults('tomorrow')).toThrow(RangeError);
  });

  it('starts the From field at Kosice, then Budapest', () => {
    expect(searchFormDefaults('2026-11-15').origins).toBe('KSC,BUD');
  });
});
