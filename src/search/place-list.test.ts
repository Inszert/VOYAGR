import { describe, expect, it } from 'vitest';
import { parseSearchForm } from './schema';
import { searchFormDefaults } from './form-defaults';
import {
  DESTINATION_MISSING_MESSAGE,
  MAX_DESTINATIONS,
  MAX_ORIGINS,
  formatPlaceList,
  parsePlaceList,
} from './place-list';

const TODAY = '2026-11-29';

function form(extra: Record<string, string>) {
  return { ...searchFormDefaults(TODAY), ...extra };
}

function codes(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `A${String.fromCharCode(65 + i)}A`);
}

describe('parsePlaceList', () => {
  it('reads the comma list the URL carries', () => {
    expect(parsePlaceList('KSC,BUD,VIE', 'origins')).toEqual({
      ok: true,
      tokens: ['KSC', 'BUD', 'VIE'],
    });
    expect(parsePlaceList('AYT,MLA,SPU', 'destinations')).toEqual({
      ok: true,
      tokens: ['AYT', 'MLA', 'SPU'],
    });
  });

  it('still reads a single value and the older spellings', () => {
    expect(parsePlaceList('VIE', 'origins')).toEqual({ ok: true, tokens: ['VIE'] });
    expect(parsePlaceList('vie, bts', 'origins')).toEqual({ ok: true, tokens: ['VIE', 'BTS'] });
    expect(parsePlaceList('vie bts', 'origins')).toEqual({ ok: true, tokens: ['VIE', 'BTS'] });
  });

  it('keeps a repeated code once', () => {
    expect(parsePlaceList('VIE,VIE,BUD', 'origins')).toEqual({ ok: true, tokens: ['VIE', 'BUD'] });
  });

  it('holds origins to five and destinations to ten, and says so', () => {
    expect(MAX_ORIGINS).toBe(5);
    expect(MAX_DESTINATIONS).toBe(10);

    expect(parsePlaceList(codes(5).join(','), 'origins').ok).toBe(true);
    const six = parsePlaceList(codes(6).join(','), 'origins');
    expect(six).toMatchObject({
      ok: false,
      reason: 'too_many',
      error: 'You can add up to 5 departure places.',
    });
    // Never a quietly shortened list: the caller gets the error and what fits.
    expect(six.ok ? [] : six.tokens).toHaveLength(5);

    expect(parsePlaceList(codes(10).join(','), 'destinations').ok).toBe(true);
    expect(parsePlaceList(codes(11).join(','), 'destinations')).toMatchObject({
      ok: false,
      error: 'You can add up to 10 destinations.',
    });
  });

  it('names a word that is not an airport', () => {
    expect(parsePlaceList('VIE,XX1', 'origins')).toMatchObject({
      ok: false,
      reason: 'invalid',
      error: '"XX1" is not an airport. Use three-letter airport codes, such as VIE.',
      tokens: ['VIE'],
    });
  });

  it('takes Anywhere and a region as one word, for a destination only', () => {
    expect(parsePlaceList('Anywhere', 'destinations')).toEqual({ ok: true, tokens: ['anywhere'] });
    expect(parsePlaceList('north america', 'destinations')).toEqual({
      ok: true,
      tokens: ['north-america'],
    });
    expect(parsePlaceList('anywhere', 'origins').ok).toBe(false);
    expect(parsePlaceList('anywhere,VIE', 'destinations').ok).toBe(false);
  });

  it('says what to do about an empty list', () => {
    expect(parsePlaceList('  ', 'destinations')).toMatchObject({
      ok: false,
      reason: 'empty',
      error: DESTINATION_MISSING_MESSAGE,
    });
  });

  it('writes the list the way the URL carries it', () => {
    expect(formatPlaceList(['KSC', 'BUD', 'VIE'])).toBe('KSC,BUD,VIE');
  });
});

describe('parseSearchForm with several places', () => {
  it('searches every origin and destination in the comma lists', () => {
    const parsed = parseSearchForm(
      form({ origins: 'KSC,BUD,VIE', destinations: 'AYT,MLA,SPU' }),
      [],
      undefined,
      { limitDestinations: true },
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.request.profile.origins).toEqual(['KSC', 'BUD', 'VIE']);
    expect(parsed.value.request.destinations).toEqual(['AYT', 'MLA', 'SPU']);
  });

  it('keeps an old single-value URL working', () => {
    expect(parseSearchForm(form({ origins: 'VIE', destinations: 'AYT' })).ok).toBe(true);
  });

  it('reports a bad code as an error on its own field, not a dropped place', () => {
    const parsed = parseSearchForm(form({ origins: 'KSC,12', destinations: 'AYT' }));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error.origins).toContain('"12" is not an airport');
    expect(parsed.error.destinations).toBeUndefined();
  });

  it('refuses a sixth origin and an eleventh destination', () => {
    const origins = parseSearchForm(form({ origins: codes(6).join(',') }));
    expect(origins.ok).toBe(false);
    if (!origins.ok) expect(origins.error.origins).toBe('You can add up to 5 departure places.');

    const many = codes(11).join(',');
    const destinations = parseSearchForm(form({ destinations: many }), [], undefined, {
      limitDestinations: true,
    });
    expect(destinations.ok).toBe(false);
    if (!destinations.ok) {
      expect(destinations.error.destinations).toBe('You can add up to 10 destinations.');
    }
    // An internal caller that hands over a catalogue is not a visitor's list.
    expect(parseSearchForm(form({ destinations: many })).ok).toBe(true);
  });

  it('says in words that a blank To needs a choice', () => {
    const parsed = parseSearchForm(form({ destinations: '' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.destinations).toBe(DESTINATION_MISSING_MESSAGE);
  });
});
