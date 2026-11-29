import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { JourneyChoice } from './journey-choice';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const PLACES = [{ code: 'AYT', name: 'Antalya' }];

function renderForm() {
  return render(
    <form method="get" action="/explore" aria-label="search">
      <input name="origins" defaultValue="VIE" />
      <input name="destinations" defaultValue="AYT" />
      <input name="departureDate" defaultValue="2026-12-10" />
      <input name="returnDate" defaultValue="2026-12-17" />
      <input name="passengers" defaultValue="2" />
      <JourneyChoice places={PLACES} />
      <button type="submit">Search trips</button>
    </form>,
  );
}

async function submitWith(name: string) {
  await userEvent.click(screen.getByRole('radio', { name }));
  fireEvent.submit(screen.getByRole('form', { name: 'search' }));
}

beforeEach(() => push.mockClear());

describe('JourneyChoice', () => {
  it('is a radio group with three named radios, Flights chosen first', () => {
    renderForm();
    const group = screen.getByRole('radiogroup', { name: 'What are you looking for?' });
    expect(group).toBeTruthy();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Flights',
      'Flights + hotels',
      'Hotels',
    ]);
    expect(screen.getByRole('radio', { name: 'Flights' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('moves focus between the choices with the arrow keys', async () => {
    renderForm();
    act(() => screen.getByRole('radio', { name: 'Flights' }).focus());
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Flights + hotels' })),
    );
  });

  it('leaves a Flights submit to the form itself', () => {
    renderForm();
    const form = screen.getByRole('form', { name: 'search' });
    const event = new Event('submit', { cancelable: true, bubbles: true });
    form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it('Flights + hotels goes to the stays journey carrying with=flights', async () => {
    renderForm();
    await submitWith('Flights + hotels');
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.pathname).toBe('/stays');
    expect(url.searchParams.get('with')).toBe('flights');
    expect(url.searchParams.get('destination')).toBe('Antalya');
    expect(url.searchParams.get('destinationCode')).toBe('AYT');
    expect(url.searchParams.get('checkIn')).toBe('2026-12-10');
    expect(url.searchParams.get('checkOut')).toBe('2026-12-17');
    expect(url.searchParams.get('adults')).toBe('2');
    expect(url.searchParams.get('origins')).toBe('VIE');
  });

  it('Hotels goes to /stays without with=flights', async () => {
    renderForm();
    await submitWith('Hotels');
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.pathname).toBe('/stays');
    expect(url.searchParams.has('with')).toBe(false);
    expect(url.searchParams.get('destinationCode')).toBe('AYT');
    expect(url.searchParams.get('checkIn')).toBe('2026-12-10');
  });
});
