import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CustomTripBuilder } from './custom-trip-builder';

const airports = [
  { code: 'BUD', name: 'Budapest', country: 'Hungary', priceable: true },
  { code: 'JFK', name: 'New York', country: 'United States', priceable: true },
] as never;

const two = [
  { from: 'BUD', to: 'JFK', date: '2027-03-01' },
  { from: 'JFK', to: 'BUD', date: '2027-03-08' },
];

describe('CustomTripBuilder', () => {
  it('adds a leg, continuing from where the last one ended', () => {
    render(<CustomTripBuilder airports={airports} defaultLegs={two} />);
    expect(screen.getAllByRole('listitem', { name: /^Leg \d$/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Add leg' }));
    expect(screen.getAllByRole('listitem', { name: /^Leg \d$/ })).toHaveLength(3);
    expect((screen.getByLabelText('Leg 3 from') as HTMLInputElement).value).toBe('BUD');
  });

  it('removes a leg and says a one-leg trip is too short', () => {
    render(<CustomTripBuilder airports={airports} defaultLegs={two} />);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove leg 2' }));
    expect(screen.getAllByRole('listitem', { name: /^Leg \d$/ })).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A trip needs at least 2 legs. Add another leg.',
    );
  });

  it('stops adding at six legs', () => {
    render(<CustomTripBuilder airports={airports} defaultLegs={two} />);
    const add = screen.getByRole('button', { name: 'Add leg' });
    for (let i = 0; i < 6; i += 1) fireEvent.click(add);
    expect(screen.getAllByRole('listitem', { name: /^Leg \d$/ })).toHaveLength(6);
    expect(add).toBeDisabled();
  });

  it('names a date that goes backwards', () => {
    render(<CustomTripBuilder airports={airports} defaultLegs={two} />);
    fireEvent.change(screen.getByLabelText('Leg 2 date'), { target: { value: '2027-02-01' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Leg 2 is dated before leg 1');
  });

  it('hands a valid trip to onSearch and holds back an invalid one', () => {
    const onSearch = vi.fn();
    render(<CustomTripBuilder airports={airports} defaultLegs={two} onSearch={onSearch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Search this trip' }));
    expect(onSearch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove leg 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search this trip' }));
    expect(onSearch).toHaveBeenCalledTimes(1);
  });
});
