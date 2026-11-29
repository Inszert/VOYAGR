import { describe, expect, it } from 'vitest';
import { legName, tripEnd, tripStart, validateCustomTrip } from './custom-trip';

const leg = (from: string, to: string, date: string) => ({ from, to, date });

describe('validateCustomTrip', () => {
  it('accepts the Budapest, New York, Sao Paulo, Kosice trip', () => {
    const trip = {
      legs: [
        leg('BUD', 'JFK', '2027-03-01'),
        leg('JFK', 'GRU', '2027-03-08'),
        leg('GRU', 'KSC', '2027-03-15'),
      ],
    };
    expect(validateCustomTrip(trip)).toEqual([]);
    expect(tripStart(trip)).toBe('BUD');
    expect(tripEnd(trip)).toBe('KSC');
  });

  it('says a single leg is too short', () => {
    expect(validateCustomTrip({ legs: [leg('BUD', 'JFK', '2027-03-01')] })).toEqual([
      'A trip needs at least 2 legs. Add another leg.',
    ]);
  });

  it('says more than six legs is too long', () => {
    const legs = Array.from({ length: 7 }, (_, i) =>
      leg(i % 2 ? 'JFK' : 'BUD', i % 2 ? 'BUD' : 'JFK', '2027-03-01'),
    );
    expect(validateCustomTrip({ legs })).toContain('A trip can have at most 6 legs. Remove a leg.');
  });

  it('names a leg that goes to the same place', () => {
    const reasons = validateCustomTrip({
      legs: [leg('BUD', 'bud', '2027-03-01'), leg('BUD', 'JFK', '2027-03-02')],
    });
    expect(reasons).toEqual(['Leg 1 goes from BUD to the same place. Choose a different airport.']);
  });

  it('names a date that goes backwards', () => {
    const reasons = validateCustomTrip({
      legs: [leg('BUD', 'JFK', '2027-03-10'), leg('JFK', 'GRU', '2027-03-02')],
    });
    expect(reasons).toEqual(['Leg 2 is dated before leg 1. Dates must not go backwards.']);
  });

  it('allows two legs on the same day', () => {
    expect(
      validateCustomTrip({
        legs: [leg('BUD', 'JFK', '2027-03-10'), leg('JFK', 'GRU', '2027-03-10')],
      }),
    ).toEqual([]);
  });

  it('names missing places, missing dates and impossible dates', () => {
    const reasons = validateCustomTrip({
      legs: [leg('BUD', '', '2027-03-01'), leg('JFK', 'GRU', ''), leg('GRU', 'BUD', '2027-02-30')],
    });
    expect(reasons).toEqual([
      'Leg 1 needs both a From and a To airport.',
      'Leg 2 needs a date.',
      'Leg 3 has a date that is not a real calendar date.',
    ]);
  });
});

describe('legName', () => {
  it('uses the airports once chosen and the position before', () => {
    expect(legName(leg('bud', 'jfk', ''), 0)).toBe('BUD to JFK');
    expect(legName(leg('BUD', '', ''), 1)).toBe('Leg 2');
  });
});
