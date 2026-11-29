import { describe, expect, it } from 'vitest';
import { checkedSentence } from './landing-copy';

describe('checkedSentence', () => {
  it('reads minutes, hours and days from the real age', () => {
    expect(checkedSentence(12 * 60_000)).toBe('Prices checked 12 minutes ago');
    expect(checkedSentence(60_000)).toBe('Prices checked 1 minute ago');
    expect(checkedSentence(3 * 3_600_000)).toBe('Prices checked 3 hours ago');
    expect(checkedSentence(2 * 86_400_000)).toBe('Prices checked 2 days ago');
  });

  it('says so when nobody dated the prices, rather than inventing a time', () => {
    expect(checkedSentence(null)).toBe('We do not know when prices were last checked');
  });
});
