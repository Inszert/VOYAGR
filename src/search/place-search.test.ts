import { describe, expect, it } from 'vitest';
import { listAirports } from './destination-names';
import { searchPlaces } from './place-search';

const airports = listAirports();

describe('searchPlaces', () => {
  it('finds an airport by its code', () => {
    const [first] = searchPlaces(airports, 'KSC', 'origins');
    expect(first).toMatchObject({ kind: 'airport', codes: ['KSC'] });
  });

  it('puts a whole airport code before a country or a city that merely starts with the same letters', () => {
    // VIE is Vienna's code and the start of "Vietnam": Enter on the first option must be Vienna.
    for (const field of ['origins', 'destinations'] as const) {
      const [first] = searchPlaces(airports, 'VIE', field);
      expect(first).toMatchObject({ kind: 'airport', codes: ['VIE'] });
    }
    // Lower case is the same code.
    expect(searchPlaces(airports, 'vie', 'origins')[0]).toMatchObject({ codes: ['VIE'] });
  });

  it('offers a multi-airport city as all of its airports', () => {
    const london = searchPlaces(airports, 'London', 'origins').find((o) => o.kind === 'city');
    expect(london?.codes).toEqual(expect.arrayContaining(['LHR', 'LGW']));
  });

  it('offers a country as a group of its airports', () => {
    const hungary = searchPlaces(airports, 'Hungary', 'origins').find((o) => o.kind === 'country');
    expect(hungary?.codes).toContain('BUD');
  });

  it('offers Anywhere and regions in To only', () => {
    expect(searchPlaces(airports, 'any', 'destinations').map((o) => o.kind)).toContain('anywhere');
    expect(searchPlaces(airports, 'any', 'origins').map((o) => o.kind)).not.toContain('anywhere');
    expect(searchPlaces(airports, 'Euro', 'destinations')[0]).toMatchObject({
      kind: 'region',
      word: 'europe',
    });
  });

  it('finds nothing for an empty term', () => {
    expect(searchPlaces(airports, '  ', 'origins')).toEqual([]);
  });
});
