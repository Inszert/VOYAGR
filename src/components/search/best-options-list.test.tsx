import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { money } from '@/core/money';
import type { PricedCandidate } from '@/core/best-options';
import { BestOptionsList } from './best-options-list';

const NOW = Date.parse('2026-11-29T12:00:00.000Z');

function cand(origin: string, destination: string, amount: number, over = {}): PricedCandidate {
  return {
    origin,
    destination,
    departureDate: '2027-01-18',
    returnDate: '2027-01-25',
    nights: 7,
    stops: 0,
    total: money(amount, 'EUR'),
    travellers: 2,
    transferIncluded: false,
    observedAt: '2026-11-29T10:30:00.000Z',
    providerId: 'kiwi-mcp',
    ...over,
  };
}

const CANDS = [
  cand('KSC', 'AYT', 57200, { stops: 2, nights: 11 }),
  cand('VIE', 'AYT', 26200, { stops: 0, nights: 7 }),
  cand('BUD', 'MLA', 9000, { stops: 1, nights: 5 }),
];
const PAIRS = [
  { origin: 'KSC', destination: 'MLA' },
  { origin: 'KSC', destination: 'AYT' },
];

function setup(props: Partial<React.ComponentProps<typeof BestOptionsList>> = {}) {
  const onSelect = vi.fn();
  render(
    <BestOptionsList
      candidates={CANDS}
      pairs={PAIRS}
      now={NOW}
      onSelect={onSelect}
      compareHref={(p) => `/explore?from=${p.origin}&to=${p.destination}`}
      {...props}
    />,
  );
  return { onSelect };
}

const routeNames = () =>
  screen
    .getAllByRole('listitem')
    .map((li) => /([A-Z]{3}) to ([A-Z]{3})/.exec(li.textContent ?? '')?.[0]);

describe('BestOptionsList', () => {
  it('has a heading and a list, cheapest whole trip first, unpriced last', () => {
    setup();
    expect(screen.getByRole('heading', { name: /best options/i })).toBeInTheDocument();
    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(routeNames()).toEqual(['BUD to MLA', 'VIE to AYT', 'KSC to AYT', 'KSC to MLA']);
  });

  it('shows the total, per person, dates, stops, length, a text tier and the price age', () => {
    setup();
    const row = screen.getAllByRole('listitem')[1]!;
    expect(row).toHaveTextContent('€262.00');
    expect(row).toHaveTextContent('€131.00 per person');
    expect(row).toHaveTextContent('18 Jan 2027 to 25 Jan 2027');
    expect(row).toHaveTextContent('non-stop');
    expect(row).toHaveTextContent('7 nights');
    expect(row).toHaveTextContent('checked 1 h ago');
    expect(row).toHaveTextContent('flights only');
    expect(within(screen.getAllByRole('listitem')[0]!).getByText('Cheapest')).toBeInTheDocument();
  });

  it('lists unpriced pairs as "no price yet" with a way to check once', () => {
    setup();
    const row = screen.getAllByRole('listitem')[3]!;
    expect(row).toHaveTextContent('KSC to MLA');
    expect(row).toHaveTextContent('no price yet, check once');
    expect(within(row).getByRole('link', { name: /KSC to MLA/ })).toHaveAttribute(
      'href',
      '/explore?from=KSC&to=MLA',
    );
  });

  it('changes the order when the sort changes', async () => {
    setup();
    await userEvent.selectOptions(screen.getByLabelText('Sort best options'), 'stops');
    expect(routeNames()).toEqual(['VIE to AYT', 'BUD to MLA', 'KSC to AYT', 'KSC to MLA']);
    await userEvent.selectOptions(screen.getByLabelText('Sort best options'), 'shortest');
    expect(routeNames()).toEqual(['BUD to MLA', 'VIE to AYT', 'KSC to AYT', 'KSC to MLA']);
  });

  it('shows the top rows and a Show all control', async () => {
    setup({ limit: 2 });
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 4' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
  });

  it('calls onSelect with the pair on a click, and compare dates is a link', async () => {
    const { onSelect } = setup();
    await userEvent.click(screen.getByRole('button', { name: /VIE to AYT/ }));
    expect(onSelect).toHaveBeenCalledWith({ origin: 'VIE', destination: 'AYT' });
    expect(screen.getByRole('link', { name: 'Compare dates for VIE to AYT' })).toHaveAttribute(
      'href',
      '/explore?from=VIE&to=AYT',
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('says what the price covers: flights quoted, hotel and transfer excluded, in words', () => {
    setup();
    const group = within(screen.getAllByRole('listitem')[0]!).getByRole('group', {
      name: 'What the price includes',
    });
    expect(group).toHaveTextContent('Flights quoted');
    expect(group).toHaveTextContent('Hotel excluded');
    expect(group).toHaveTextContent('Transfer excluded');
  });

  it('has one primary action per priced card, and says no price once on an unpriced one', () => {
    setup();
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]!).getAllByRole('link')).toHaveLength(1);
    expect(rows[3]!.textContent?.match(/no price yet, check once/gi)).toHaveLength(1);
  });

  it('shows a photo with the city in its alt text, and a same-size monogram where there is none', () => {
    setup({
      places: {
        AYT: {
          name: 'Antalya',
          image: {
            url: '/api/imagery/AYT',
            width: 1200,
            height: 800,
            credit: {
              author: 'A. Photographer',
              licence: 'CC BY 4.0',
              pageUrl: 'https://commons.wikimedia.org/x',
            },
          },
        },
        MLA: { name: 'Malta', image: null },
      },
    });
    const rows = screen.getAllByRole('listitem');
    const ayt = rows.find((li) => li.textContent?.includes('VIE to AYT'))!;
    const img = within(ayt).getByRole('img', { name: 'Photo of Antalya' });
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('decoding', 'async');
    expect(within(ayt).queryByTestId('place-monogram')).toBeNull();

    const mla = rows.find((li) => li.textContent?.includes('BUD to MLA'))!;
    expect(within(mla).queryByRole('img')).toBeNull();
    const tile = within(mla).getByTestId('place-monogram');
    expect(tile).toHaveTextContent('M');
    expect(tile.className).toContain('h-14');
    expect(tile.className).toContain('w-[84px]');
    expect(img.parentElement!.className).toContain('h-14');
    expect(img.parentElement!.className).toContain('w-[84px]');

    expect(screen.getAllByRole('list').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { pressed: false }).length).toBe(4);
    expect(screen.getByText('Photograph credits')).toBeInTheDocument();
  });

  it('says each state in words with its own icon: priced flight, checking, no price yet', () => {
    setup({ checkingOrigins: ['KSC'] });
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]!).getByText('Priced flight')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Checking')).toBeInTheDocument();
    cleanup();
    setup();
    expect(
      within(screen.getAllByRole('listitem')[3]!).getByText('No price yet'),
    ).toBeInTheDocument();
  });

  it('shows airline, times, stops, nights, per person and total when the offer states them', () => {
    setup({
      candidates: [
        cand('BTS', 'AGH', 31000, {
          carrier: 'FR',
          outboundDeparts: '07:30',
          outboundArrives: '09:45',
          returnDeparts: '15:20',
          returnArrives: '17:30',
          returnFrom: 'AGH',
          stops: 1,
        }),
      ],
      pairs: [],
    });
    const row = screen.getAllByRole('listitem')[0]!;
    expect(row).toHaveTextContent('Airline FR');
    expect(row).toHaveTextContent('Out 07:30 to 09:45');
    expect(row).toHaveTextContent('Back 15:20 to 17:30');
    expect(row).toHaveTextContent('1 stop');
    expect(row).toHaveTextContent('7 nights');
    expect(row).toHaveTextContent('€155.00 per person');
    expect(row).toHaveTextContent('€310.00 total');
    expect(row).toHaveTextContent('BTS → AGH · back to BTS');
  });

  it('says the return airport is not stated only when the offer has none', () => {
    setup({ candidates: [cand('BTS', 'AGH', 31000)], pairs: [] });
    expect(screen.getByText('BTS → AGH · return airport not stated')).toBeVisible();
  });

  it('lets one row return from another airport, and only that row', async () => {
    const { onSelect } = setup({
      returnAirports: [
        { value: 'AGH', label: 'Angelholm (AGH)' },
        { value: 'CPH', label: 'Copenhagen (CPH)' },
      ],
      candidates: [
        cand('BTS', 'AGH', 31000, { returnFrom: 'AGH' }),
        cand('VIE', 'AGH', 41000, { returnFrom: 'AGH' }),
      ],
      pairs: [],
    });
    const first = screen.getAllByRole('listitem')[0]!;
    await userEvent.click(
      within(first).getByRole('button', { name: 'Return from somewhere else' }),
    );
    await userEvent.selectOptions(
      within(first).getByLabelText('Return airport for BTS to AGH'),
      'CPH',
    );
    expect(first).toHaveTextContent('BTS → AGH · back from CPH to BTS');
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('VIE → AGH · back to VIE');
    await userEvent.click(within(first).getByRole('button', { name: /BTS to AGH/ }));
    expect(onSelect).toHaveBeenCalledWith({ origin: 'BTS', destination: 'AGH', returnFrom: 'CPH' });
  });
});
