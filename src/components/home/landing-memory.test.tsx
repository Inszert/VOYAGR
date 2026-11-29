import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { LandingMemory } from './landing-memory';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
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
    window.localStorage.setItem('voyagr.lastOrigins', 'VIE');
  });
  afterEach(() => {
    window.localStorage.clear();
  });

  it('reopens the page at the remembered airport when the server drew another', () => {
    render(<LandingMemory serverOrigin="BTS" hasOriginInUrl={false} hasSavedOrigin={false} />);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(String(replace.mock.calls[0]![0])).toContain('origins=VIE');
  });

  it('leaves the page alone when the server already drew that airport', () => {
    render(<LandingMemory serverOrigin="VIE" hasOriginInUrl={false} hasSavedOrigin={false} />);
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
