import { describe, expect, it } from 'vitest';
import { mayRecord, parseLandingEvent } from './landing-events';

describe('landing events', () => {
  it('accepts only the three known names', () => {
    expect(parseLandingEvent('landing_search')).toBe('landing_search');
    expect(parseLandingEvent('preset_click')).toBe('preset_click');
    expect(parseLandingEvent('watch_signup_click')).toBe('watch_signup_click');
    expect(parseLandingEvent('origins=VIE')).toBeNull();
    expect(parseLandingEvent(42)).toBeNull();
  });

  it('counts nothing unless the visitor accepted', () => {
    expect(mayRecord('accepted')).toBe(true);
    expect(mayRecord('declined')).toBe(false);
    expect(mayRecord(null)).toBe(false);
  });
});
