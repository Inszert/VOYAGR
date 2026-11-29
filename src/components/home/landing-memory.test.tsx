import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { LandingMemory } from './landing-memory';

const replace = vi.fn();
let query = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(query),
}));
vi.mock('@/app/actions/landing-events', () => ({ recordLandingEvent: vi.fn() }));

/**
 * What the front page starts From at.
 *
 * What is defended: a remembered or guessed airport is only a starting value. It opens the page
 * again with that airport when nobody has said anything, and it never overrides something the
 * visitor said: an origin in the address, or the home airport saved in their account.
 */

describe('LandingMemory', () => {
  beforeEach(() => {
    replace.mockClear();
    query = '';
    window.localStorage.setItem('voyagr.lastOrigins', 'BTS');
  });
  afterEach(() => {
    window.localStorage.clear();
  });

  it('reopens the page at the default KSC,BUD when the server drew another', () => {
    render(<LandingMemory serverOrigin="BTS" hasOriginInUrl={false} hasSavedOrigin={false} />);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(String(replace.mock.calls[0]![0]))).toContain('origins=KSC,BUD');
  });

  it('keeps the destination a visitor chose when it reopens the page with an origin', () => {
    query = 'edit=1&destinations=ARN';
    render(<LandingMemory serverOrigin="BTS" hasOriginInUrl={false} hasSavedOrigin={false} />);
    const url = new URL(String(replace.mock.calls[0]![0]), 'http://x');
    expect(url.searchParams.get('destinations')).toBe('ARN');
    expect(url.searchParams.get('origins')).toBe('KSC,BUD');
    expect(url.searchParams.get('edit')).toBe('1');
  });

  it('keeps KSC,BUD when the server drew it, even with another airport remembered', () => {
    render(<LandingMemory serverOrigin="KSC,BUD" hasOriginInUrl={false} hasSavedOrigin={false} />);
    expect(replace).not.toHaveBeenCalled();
  });

  it('does not override an origin in the address', () => {
    render(<LandingMemory serverOrigin="BTS" hasOriginInUrl hasSavedOrigin={false} />);
    expect(replace).not.toHaveBeenCalled();
  });

  it('does not override the home airport the visitor saved in their account', () => {
    render(<LandingMemory serverOrigin="BTS" hasOriginInUrl={false} hasSavedOrigin />);
    expect(replace).not.toHaveBeenCalled();
  });
});
