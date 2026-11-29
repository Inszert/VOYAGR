import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StoredFlights } from './stored-flights';
import type { StoredFlightRow } from '@/search/stored-flights-to';

const row = (over: Partial<StoredFlightRow>): StoredFlightRow => ({
  origin: 'KSC',
  originName: 'Košice',
  departureDate: '2027-08-03',
  returnDate: '2027-08-10',
  nights: 7,
  price: '€155',
  amount: 15500,
  currency: 'EUR',
  travellers: 1,
  ageMs: 3 * 3_600_000,
  ...over,
});
const hrefFor = (r: StoredFlightRow | null) =>
  r ? `/explore?origins=${r.origin}&destinations=MLA` : '/explore?origins=KSC,BUD&destinations=MLA';

describe('StoredFlights', () => {
  it('shows each row in the order given, with origin, nights, price in words, age and a link', () => {
    render(
      <StoredFlights
        placeName="Malta"
        originsLabel="Košice and Budapest"
        rows={[
          row({ origin: 'BUD', originName: 'Budapest', price: '€99' }),
          row({ departureDate: '2027-08-05' }),
        ]}
        hrefFor={hrefFor}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Flights from Košice and Budapest' })).toBeTruthy();
    const items = screen.getAllByRole('listitem');
    expect(items[0]!.textContent).toContain('Budapest (BUD)');
    expect(items[0]!.textContent).toContain('€99 total for 1 traveller');
    expect(items[1]!.textContent).toContain('Košice (KSC)');
    expect(items[1]!.textContent).toContain('7 nights');
    expect(items[1]!.textContent).toContain('Checked 3 h ago');
    const link = screen.getAllByRole('link', { name: /Compare dates/ })[0]!;
    expect(link.getAttribute('href')).toBe('/explore?origins=BUD&destinations=MLA');
  });

  it('says there are none, in one sentence, with a link to search', () => {
    render(
      <StoredFlights
        placeName="Malta"
        originsLabel="Košice and Budapest"
        rows={[]}
        hrefFor={hrefFor}
      />,
    );
    expect(screen.getByText(/No stored flights to this place yet\./).textContent).toBe(
      'No stored flights to this place yet. Search it to fetch them.',
    );
    expect(
      screen.getByRole('link', { name: 'Search it to fetch them.' }).getAttribute('href'),
    ).toBe('/explore?origins=KSC,BUD&destinations=MLA');
  });
});
