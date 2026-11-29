import { describe, expect, it } from 'vitest';
import { demoFallbackAllowed, isDemoProvenance } from './demo-fallback';

describe('demoFallbackAllowed', () => {
  it('is allowed only in local memory mode outside production', () => {
    expect(demoFallbackAllowed({ nodeEnv: 'development', localMemoryMode: true })).toBe(true);
    expect(demoFallbackAllowed({ nodeEnv: 'test', localMemoryMode: true })).toBe(true);
  });

  it('is never allowed in production, even in local mode', () => {
    expect(demoFallbackAllowed({ nodeEnv: 'production', localMemoryMode: true })).toBe(false);
  });

  it('is not allowed when a database holds the prices', () => {
    expect(demoFallbackAllowed({ nodeEnv: 'development', localMemoryMode: false })).toBe(false);
  });
});

describe('isDemoProvenance', () => {
  it('names fixtures and sandboxes only', () => {
    expect(isDemoProvenance('mock')).toBe(true);
    expect(isDemoProvenance('test')).toBe(true);
    for (const p of ['live', 'cached', 'indicative', 'unavailable'] as const) {
      expect(isDemoProvenance(p)).toBe(false);
    }
  });
});
