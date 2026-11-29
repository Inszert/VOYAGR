import { describe, expect, it } from 'vitest';
import { DEFAULT_ORIGINS, guessOrigin } from './origin-guess';

describe('guessOrigin', () => {
  // Owner decision: Kosice and Budapest are the default departure for every visitor.
  it('is Kosice and Budapest for any browser, whatever its time zone', () => {
    expect(guessOrigin('Europe/Vienna', ['de-AT'])).toBe('KSC,BUD');
    expect(guessOrigin('Europe/Bratislava', ['sk-SK'])).toBe('KSC,BUD');
    expect(guessOrigin('Asia/Tokyo', ['ja-JP'])).toBe('KSC,BUD');
    expect(guessOrigin(undefined, [])).toBe('KSC,BUD');
  });

  it('exports the same default', () => {
    expect(DEFAULT_ORIGINS).toBe('KSC,BUD');
  });
});
