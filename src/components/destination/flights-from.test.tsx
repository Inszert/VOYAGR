import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FlightsFrom } from './flights-from';

const base = { travellers: 2, ageMs: 3_600_000, exclusions: null };

describe('FlightsFrom', () => {
  it('shows the stored price and when it was fetched', () => {
    render(<FlightsFrom {...base} from="€365" tripKnown />);
    expect(screen.getByText('€365')).toBeTruthy();
    expect(screen.getByText(/Flights for 2 travellers, from/)).toBeTruthy();
    expect(screen.getByText('Updated 1 h ago')).toBeTruthy();
  });

  it('says there is no stored price, and what to do, when the trip is known but unpriced', () => {
    render(<FlightsFrom {...base} from={null} tripKnown />);
    expect(
      screen.getByText('No stored price yet for this place. Search it to fetch one.'),
    ).toBeTruthy();
  });

  it('asks to open the page from a search when there is no trip at all', () => {
    render(<FlightsFrom {...base} from={null} tripKnown={false} />);
    expect(screen.getByText(/Open this page from a search/)).toBeTruthy();
  });
});
