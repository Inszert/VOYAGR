import { describe, expect, it } from 'vitest';
import { guessOrigin, parseStoredOrigins } from './origin-guess';

describe('guessOrigin', () => {
  it('maps a time zone to a nearby airport', () => {
    expect(guessOrigin('Europe/Vienna')).toBe('VIE');
  });

  it('can start at Kosice for a Slovak browser in the Slovak zone', () => {
    expect(guessOrigin('Europe/Bratislava', ['sk-SK'])).toBe('KSC');
    expect(guessOrigin('Europe/Bratislava', ['en-GB'])).toBe('BTS');
  });

  it('says null for an unknown zone rather than guessing', () => {
    expect(guessOrigin('Pacific/Chatham')).toBeNull();
    expect(guessOrigin(undefined)).toBeNull();
  });
});

describe('parseStoredOrigins', () => {
  it('keeps only three-letter codes and at most five', () => {
    expect(parseStoredOrigins('vie, KSC,<script>,BUD,BTS,IST,PRG,WAW')).toEqual([
      'VIE',
      'KSC',
      'BUD',
      'BTS',
      'IST',
    ]);
    expect(parseStoredOrigins(null)).toEqual([]);
  });
});
