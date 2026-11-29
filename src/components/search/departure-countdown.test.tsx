import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { DepartureLine, departureCodes } from './departure-line';
import { LookupCountdown, secondsLeft } from './lookup-countdown';

const airports = [
  { code: 'BUD', name: 'Budapest' },
  { code: 'KSC', name: 'Košice' },
];

describe('DepartureLine', () => {
  it('says no airport is selected for an empty list', () => {
    render(<DepartureLine codes={departureCodes('')} airports={airports} />);
    expect(screen.getByText('No departure airport selected')).toBeTruthy();
  });

  it('names one airport', () => {
    render(<DepartureLine codes={departureCodes('bud')} airports={airports} />);
    expect(screen.getByText('From Budapest (BUD)')).toBeTruthy();
  });

  it('names two airports in words', () => {
    render(<DepartureLine codes={departureCodes('BUD, KSC')} airports={airports} />);
    expect(screen.getByText('From Budapest (BUD) and Košice (KSC)')).toBeTruthy();
  });
});

describe('LookupCountdown', () => {
  afterEach(() => vi.useRealTimers());

  it('rounds up and never goes negative', () => {
    expect(secondsLeft(4000, 0)).toBe(4);
    expect(secondsLeft(4000, 1)).toBe(4);
    expect(secondsLeft(4000, 3999)).toBe(1);
    expect(secondsLeft(4000, 9000)).toBe(0);
  });

  it('counts down, switches to the live stage and stops at 0', () => {
    vi.useFakeTimers();
    render(<LookupCountdown budgetMs={4000} />);
    expect(screen.getByText('Looking up flights: about 4 s left')).toBeTruthy();
    expect(screen.getByText('Checking stored flights…')).toBeTruthy();

    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByText('Looking up flights: about 2 s left')).toBeTruthy();
    expect(screen.getByText(/Checking live flights/)).toBeTruthy();

    act(() => void vi.advanceTimersByTime(10000));
    expect(screen.getByText('Looking up flights: about 0 s left')).toBeTruthy();
  });

  it('is one polite live region with one name', () => {
    render(<LookupCountdown budgetMs={4000} />);
    const regions = screen.getAllByRole('status');
    expect(regions).toHaveLength(1);
    expect(regions[0]?.getAttribute('aria-live')).toBe('polite');
    expect(screen.getByRole('status', { name: 'Looking up flights' })).toBeTruthy();
  });

  it('pulses a dot beside the status words, and keeps the words', () => {
    render(<LookupCountdown budgetMs={4000} />);
    const status = screen.getByRole('status', { name: 'Looking up flights' });
    expect(status.textContent).toMatch(/Checking stored flights/);
    expect(status.querySelector('[data-motion]')?.getAttribute('data-motion')).toBe('full');
  });

  it('is still under prefers-reduced-motion, and the words stay', () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      render(<LookupCountdown budgetMs={4000} />);
      const status = screen.getByRole('status', { name: 'Looking up flights' });
      expect(status.querySelector('[data-motion]')?.getAttribute('data-motion')).toBe('still');
      expect(status.textContent).toMatch(/Checking stored flights/);
    } finally {
      window.matchMedia = original;
    }
  });
});
