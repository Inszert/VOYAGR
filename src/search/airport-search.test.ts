import { describe, expect, it } from 'vitest';
import { allAirports, resolveAirport } from '@/providers/reference/airports';
import { airportsOfCity, cityOfAirport, expandCity, multiAirportCities } from './airport-cities';
import { normaliseText, searchAirports } from './airport-search';
import { listAirports } from './destination-names';
import { nearbyAirports } from './nearby-airports';

const catalogue = listAirports();
const codes = (term: string, limit = 8) =>
  searchAirports(catalogue, term, limit).map((a) => a.code);

describe('the catalogue', () => {
  it('has a unique IATA code and an in-range position for every airport', () => {
    const airports = allAirports();
    const seen = new Set<string>();
    for (const airport of airports) {
      expect(airport.code).toMatch(/^[A-Z]{3}$/);
      expect(seen.has(airport.code)).toBe(false);
      seen.add(airport.code);
      const [lng, lat] = airport.position;
      expect(Number.isFinite(lng) && Math.abs(lng) <= 180).toBe(true);
      expect(Number.isFinite(lat) && Math.abs(lat) <= 90).toBe(true);
    }
    expect(airports.length).toBeGreaterThan(4000);
  });

  it('offers every airport to the From and To fields, not a hand-picked list', () => {
    expect(catalogue.length).toBe(allAirports().length);
    expect(catalogue.some((a) => a.code === 'KSC')).toBe(true);
  });
});

describe('normaliseText', () => {
  it('drops accents and case', () => {
    expect(normaliseText('Košice')).toBe('kosice');
    expect(normaliseText('Zürich')).toBe('zurich');
    expect(normaliseText('København')).toBe('kobenhavn');
  });
});

describe('searchAirports', () => {
  const home: Record<string, { city: string[]; name: string; country: string }> = {
    KSC: { city: ['Kosice', 'Košice'], name: 'Košice International Airport', country: 'Slovakia' },
    TAT: { city: ['Poprad'], name: 'Poprad-Tatry Airport', country: 'Slovakia' },
    DEB: { city: ['Debrecen'], name: 'Debrecen International Airport', country: 'Hungary' },
    BTS: { city: ['Bratislava'], name: 'Bratislava Airport', country: 'Slovakia' },
    BUD: {
      city: ['Budapest'],
      name: 'Budapest Liszt Ferenc International Airport',
      country: 'Hungary',
    },
    VIE: { city: ['Vienna', 'Wien'], name: 'Vienna International Airport', country: 'Austria' },
  };

  for (const [code, how] of Object.entries(home)) {
    it(`finds ${code} by code, city, airport name and country`, () => {
      expect(codes(code.toLowerCase())[0]).toBe(code);
      for (const city of how.city) expect(codes(city, 20)).toContain(code);
      expect(codes(resolveAirport(code)?.name ?? how.name, 10)).toContain(code);
      expect(codes(how.country, 400)).toContain(code);
    });
  }

  it('finds Kosice with and without the accent', () => {
    expect(codes('Kosice')[0]).toBe('KSC');
    expect(codes('Košice')[0]).toBe('KSC');
  });

  it('finds Vienna from Wien', () => {
    expect(codes('Wien')[0]).toBe('VIE');
  });

  it('puts the exact code before a city that merely starts the same way', () => {
    expect(codes('BUD')[0]).toBe('BUD');
  });

  it('ranks a city prefix before an airport-name match', () => {
    const list = [
      { code: 'AAA', name: 'Elsewhere', country: 'X', detail: 'Paris Memorial Field' },
      { code: 'BBB', name: 'Paris', country: 'Y', detail: 'Main' },
      { code: 'CCC', name: 'Nowhere', country: 'Parisland' },
    ];
    expect(searchAirports(list, 'paris').map((a) => a.code)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('finds nothing for an empty term and respects the limit', () => {
    expect(searchAirports(catalogue, '  ')).toEqual([]);
    expect(codes('a', 3)).toHaveLength(3);
  });
});

describe('nearbyAirports', () => {
  it('lists Poprad (TAT), Debrecen (DEB) and Budapest (BUD) near Kosice, nearest first', () => {
    const near = nearbyAirports('KSC', { limit: 12 }) ?? [];
    const found = near.map((a) => a.code);
    expect(found).toContain('TAT');
    expect(found).toContain('DEB');
    expect(found).toContain('BUD');
    expect(found).not.toContain('KSC');
    const km = near.map((a) => a.km);
    expect(km).toEqual([...km].sort((a, b) => a - b));
    const tat = near.find((a) => a.code === 'TAT');
    expect(tat?.km).toBeGreaterThan(60);
    expect(tat?.km).toBeLessThan(110);
  });

  it('honours the radius and the limit, and says null for an unknown code', () => {
    expect(nearbyAirports('KSC', { withinKm: 1 })).toEqual([]);
    expect(nearbyAirports('KSC', { limit: 2 })).toHaveLength(2);
    expect(nearbyAirports('ZZZ')).toBeNull();
  });
});

describe('multi-airport cities', () => {
  it('only names airports the catalogue knows, and each is in one group', () => {
    const seen = new Set<string>();
    for (const city of multiAirportCities()) {
      const group = airportsOfCity(city) ?? [];
      expect(group.length).toBeGreaterThan(0);
      for (const code of group) {
        expect(seen.has(code)).toBe(false);
        seen.add(code);
      }
    }
  });

  it('expands London, Paris and Istanbul to all their airports, ignoring case and accents', () => {
    expect(expandCity('london')).toEqual(expect.arrayContaining(['LHR', 'LGW', 'STN']));
    expect(expandCity('Paris')).toEqual(expect.arrayContaining(['CDG', 'ORY']));
    expect(expandCity('Istanbul')).toEqual(expect.arrayContaining(['IST', 'SAW']));
    expect(cityOfAirport('lhr')).toBe('London');
  });

  it('leaves a single-airport city alone, Budapest included', () => {
    expect(airportsOfCity('Budapest')).toBeNull();
    expect(expandCity('bud')).toEqual(['BUD']);
    expect(cityOfAirport('BUD')).toBeNull();
  });
});
