// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AllDestinations } from './landing-sections';
import { EXCLUDED_STORAGE_KEY } from '@/discovery/excluded-places';
import { WhatToDoPlaceView } from '@/components/search/what-to-do';

const GROUPS = [
  {
    label: 'Europe',
    places: [
      { code: 'EVE', name: 'Evenes' },
      { code: 'OSL', name: 'Oslo' },
    ],
  },
];

function open() {
  render(<AllDestinations groups={GROUPS} />);
  fireEvent.click(screen.getByText('All destinations, by region'));
}

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(cleanup);

describe('hiding a destination', () => {
  it('hides the place, remembers it, and the restore control brings it back', () => {
    open();
    expect(screen.getByRole('link', { name: 'Evenes' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show hidden/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hide Evenes' }));

    expect(screen.queryByRole('link', { name: 'Evenes' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Oslo' })).toBeTruthy();
    expect(window.localStorage.getItem(EXCLUDED_STORAGE_KEY)).toBe('EVE');

    fireEvent.click(screen.getByRole('button', { name: 'Show hidden (1)' }));

    expect(screen.getByRole('link', { name: 'Evenes' })).toBeTruthy();
    expect(window.localStorage.getItem(EXCLUDED_STORAGE_KEY)).toBeNull();
  });

  it('ignores a malformed stored value', () => {
    window.localStorage.setItem(EXCLUDED_STORAGE_KEY, '<b>,OSL1,EVE');
    open();
    expect(screen.queryByRole('link', { name: 'Evenes' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Oslo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show hidden (1)' })).toBeTruthy();
  });
});

describe('WhatToDoPlaceView', () => {
  it('says plainly there is no guide and lists the places we have', () => {
    render(<WhatToDoPlaceView place="Norway" places={[{ code: 'EVE', name: 'Evenes' }]} />);
    expect(screen.getByText('What to do in Norway')).toBeTruthy();
    fireEvent.click(screen.getByText('What to do in Norway'));
    expect(screen.getByText(/do not have a guide/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Evenes/ }).getAttribute('href')).toBe(
      '/destinations/EVE#things',
    );
  });
});
