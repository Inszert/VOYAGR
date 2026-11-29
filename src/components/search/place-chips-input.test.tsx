import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { listAirports } from '@/search/destination-names';
import { PlaceChipsInput } from './place-chips-input';

const airports = listAirports();

function Form({
  name = 'origins',
  label = 'From',
  defaultValue = '',
  error,
  onSubmit = () => undefined,
}: {
  name?: 'origins' | 'destinations';
  label?: string;
  defaultValue?: string;
  error?: string;
  onSubmit?: (data: FormData) => void;
}) {
  return (
    <form
      aria-label="Search"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(new FormData(event.currentTarget));
      }}
    >
      <PlaceChipsInput
        label={label}
        name={name}
        defaultValue={defaultValue}
        airports={airports}
        required
        {...(error ? { error } : {})}
      />
      <button type="submit">Search</button>
    </form>
  );
}

function sent(container: HTMLElement, name: string): string {
  const form = container.querySelector('form')!;
  return String(new FormData(form).get(name));
}

describe('the place chips field', () => {
  it('turns what was in the address into one chip per place, each with a Remove button', () => {
    render(<Form defaultValue="KSC,BUD, VIE" />);
    const chosen = screen.getByRole('list', { name: 'Chosen departure places' });
    expect(within(chosen).getAllByRole('listitem')).toHaveLength(3);
    for (const code of ['KSC', 'BUD', 'VIE']) {
      expect(screen.getByRole('button', { name: `Remove ${code}` })).toBeInTheDocument();
    }
  });

  it('adds a place with the keyboard and submits the comma list', async () => {
    const { container } = render(<Form />);
    const field = screen.getByRole('combobox', { name: /^From/ });

    await userEvent.type(field, 'KSC');
    expect(field).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('KSC');
    await userEvent.keyboard('{Enter}');

    await userEvent.type(field, 'BUD');
    await userEvent.keyboard('{Enter}');

    expect(screen.getByRole('button', { name: 'Remove KSC' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove BUD' })).toBeInTheDocument();
    expect(sent(container, 'origins')).toBe('KSC,BUD');
    // The visible box sends nothing of its own.
    expect(field).not.toHaveAttribute('name');
  });

  it('moves through the list with the arrow keys and closes it with Escape', async () => {
    render(<Form />);
    const field = screen.getByRole('combobox', { name: /^From/ });
    await userEvent.type(field, 'Lon');
    const first = screen.getByRole('option', { selected: true });
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { selected: true })).not.toBe(first);

    await userEvent.keyboard('{Escape}');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('expands a city with several airports into a chip for each', async () => {
    render(<Form />);
    await userEvent.type(screen.getByRole('combobox', { name: /^From/ }), 'London');
    await userEvent.click(screen.getByRole('option', { name: /London \(all airports\)/ }));
    expect(screen.getByRole('button', { name: 'Remove LHR' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove LGW' })).toBeInTheDocument();
  });

  it('removes a place with its button, and with Backspace in the empty box', async () => {
    const { container } = render(<Form defaultValue="KSC,BUD,VIE" />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove BUD' }));
    expect(screen.queryByRole('button', { name: 'Remove BUD' })).toBeNull();
    expect(sent(container, 'origins')).toBe('KSC,VIE');

    await userEvent.click(screen.getByRole('combobox', { name: /^From/ }));
    await userEvent.keyboard('{Backspace}');
    expect(sent(container, 'origins')).toBe('KSC');
  });

  it('says in words, next to the field, when five origins are chosen, and still lets one go', async () => {
    const { container } = render(<Form defaultValue="VIE,BUD,BTS,KSC,TAT" />);
    const field = screen.getByRole('combobox', { name: /^From/ });
    const message = screen.getByText('You can add up to 5 departure places.');
    expect(field.getAttribute('aria-describedby')).toContain(message.id);

    // No more suggestions, but the field stays usable.
    await userEvent.type(field, 'Prag');
    expect(screen.queryByRole('option')).toBeNull();
    expect(field).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: 'Remove TAT' }));
    expect(screen.queryByText('You can add up to 5 departure places.')).toBeNull();
    expect(sent(container, 'origins')).toBe('VIE,BUD,BTS,KSC');
  });

  it('keeps Anywhere as a chip that stands alone', async () => {
    const { container } = render(<Form name="destinations" label="To" defaultValue="AYT" />);
    const field = screen.getByRole('combobox', { name: /^To/ });
    await userEvent.type(field, 'Anyw');
    await userEvent.click(screen.getByRole('option', { name: /Anywhere/ }));
    expect(screen.getByRole('button', { name: 'Remove Anywhere' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove AYT' })).toBeNull();
    expect(sent(container, 'destinations')).toBe('anywhere');
  });

  it('keeps what the visitor typed and shows the server message tied to the field', () => {
    render(<Form defaultValue="KSC,XX1" error={'"XX1" is not an airport.'} />);
    const field = screen.getByRole('combobox', { name: /^From/ });
    expect(screen.getByRole('button', { name: 'Remove XX1' })).toBeInTheDocument();
    const message = screen.getByText('"XX1" is not an airport.');
    expect(field.getAttribute('aria-describedby')).toContain(message.id);
    expect(field).toHaveAttribute('aria-invalid', 'true');
  });

  it('submits on Enter when it is valid', async () => {
    const onSubmit = vi.fn();
    render(<Form defaultValue="VIE" onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('combobox', { name: /^From/ }));
    await userEvent.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect((onSubmit.mock.calls[0]![0] as FormData).get('origins')).toBe('VIE');
  });

  it('does not submit an empty field, and says why beside it', async () => {
    const onSubmit = vi.fn();
    render(<Form name="destinations" label="To" onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      screen.getByText('Choose where to go: an airport, a city, a country, or Anywhere.'),
    ).toBeInTheDocument();
  });

  it('renders no alert node while there is nothing to say', () => {
    render(<Form />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps text that is not a place on Enter and says to pick from the list', async () => {
    const { container } = render(<Form onSubmit={() => undefined} />);
    const field = screen.getByRole('combobox', { name: /^From/ });
    await userEvent.type(field, 'zzqx{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a place from the list.');
    expect(field).toHaveValue('zzqx');
    expect(sent(container, 'origins')).toBe('');
  });

  it('takes the highlighted suggestion on Enter for a partly typed name', async () => {
    const { container } = render(<Form />);
    const field = screen.getByRole('combobox', { name: /^From/ });
    await userEvent.type(field, 'Vienn{Enter}');
    expect(sent(container, 'origins')).toBe('VIE');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
