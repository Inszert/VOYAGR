import { describe, expect, it } from 'vitest';
import { parseStoredExcluded, withExcluded, MAX_EXCLUDED } from './excluded-places';

describe('parseStoredExcluded', () => {
  it('keeps only well-formed three-letter codes, once each, in upper case', () => {
    expect(parseStoredExcluded('eve, OSL,osl,<script>,AB,ABCD,1AB')).toEqual(['EVE', 'OSL']);
  });
  it('reads nothing as nothing', () => {
    expect(parseStoredExcluded(null)).toEqual([]);
    expect(parseStoredExcluded('')).toEqual([]);
  });
  it('is bounded', () => {
    const many = Array.from({ length: 900 }, (_, i) =>
      String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26), 65 + Math.floor(i / 676)),
    ).join(',');
    expect(parseStoredExcluded(many).length).toBeLessThanOrEqual(MAX_EXCLUDED);
  });
  it('adds a code without duplicating it', () => {
    expect(withExcluded('EVE', 'osl')).toBe('EVE,OSL');
    expect(withExcluded('EVE', 'EVE')).toBe('EVE');
  });
});
