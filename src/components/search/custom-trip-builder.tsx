'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import {
  MAX_CUSTOM_LEGS,
  validateCustomTrip,
  type CustomLeg,
  type CustomTrip,
} from '@/core/custom-trip';
import { searchAirports } from '@/search/airport-search';
import type { AirportSuggestion } from '@/search/destination-names';

/**
 * Build your own trip: an ordered list of one-way legs, each with a From, a To and a date.
 *
 * The airport fields are plain labelled inputs backed by a native suggestion list drawn from the
 * airport search, so a code or a city name both work. The reasons the trip cannot be searched yet
 * are listed in words beside the legs, once the visitor has touched the list. Searching is the
 * caller's job: `onSearch` is handed a trip only when it is valid.
 */

export interface CustomTripBuilderProps {
  airports: readonly AirportSuggestion[];
  defaultLegs?: readonly CustomLeg[];
  onSearch?: (trip: CustomTrip) => void;
}

const BLANK: CustomLeg = { from: '', to: '', date: '' };
const FIELD =
  'bg-panel text-text border-hairline h-11 w-full min-w-0 rounded-(--radius-control,0.5rem) border px-3 text-base';

/** What a typed word stands for: the airport code when one matches, else the word as typed. */
function resolveCode(airports: readonly AirportSuggestion[], text: string): string {
  const word = text.trim();
  if (/^[A-Za-z]{3}$/.test(word)) return word.toUpperCase();
  const [best] = searchAirports(airports, word, 1);
  return best ? best.code : word;
}

function AirportField(props: {
  id: string;
  label: string;
  value: string;
  airports: readonly AirportSuggestion[];
  onChange: (value: string) => void;
}): React.ReactElement {
  const listId = `${props.id}-options`;
  const options = React.useMemo(
    () => searchAirports(props.airports, props.value, 6),
    [props.airports, props.value],
  );
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={props.id} className="text-muted text-sm">
        {props.label}
      </label>
      <input
        id={props.id}
        className={FIELD}
        list={listId}
        autoComplete="off"
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onBlur={(event) => {
          const resolved = resolveCode(props.airports, event.target.value);
          if (resolved !== event.target.value) props.onChange(resolved);
        }}
      />
      <datalist id={listId}>
        {options.map((airport) => (
          <option key={airport.code} value={airport.code}>
            {airport.name}
          </option>
        ))}
      </datalist>
    </div>
  );
}

export function CustomTripBuilder({
  airports,
  defaultLegs,
  onSearch,
}: CustomTripBuilderProps): React.ReactElement {
  const [legs, setLegs] = React.useState<CustomLeg[]>(() =>
    defaultLegs && defaultLegs.length > 0 ? [...defaultLegs] : [BLANK],
  );
  const [touched, setTouched] = React.useState(false);
  const base = React.useId();

  const reasons = validateCustomTrip({ legs });

  const update = (index: number, patch: Partial<CustomLeg>): void => {
    setTouched(true);
    setLegs((current) =>
      current.map((leg, i) => {
        if (i !== index) return leg;
        return { ...leg, ...patch };
      }),
    );
  };

  const add = (): void => {
    setTouched(true);
    setLegs((current) => {
      if (current.length >= MAX_CUSTOM_LEGS) return current;
      const last = current[current.length - 1];
      return [...current, { from: last?.to ?? '', to: '', date: last?.date ?? '' }];
    });
  };

  const remove = (index: number): void => {
    setTouched(true);
    setLegs((current) => current.filter((_, i) => i !== index));
  };

  return (
    <section aria-labelledby={`${base}-heading`} className="flex flex-col gap-4">
      <h2 id={`${base}-heading`} className="text-text text-xl font-semibold">
        Build your own trip
      </h2>

      <ol className="flex flex-col gap-4">
        {legs.map((leg, index) => (
          <li
            key={index}
            aria-label={`Leg ${index + 1}`}
            className="border-hairline flex flex-col gap-3 rounded-lg border p-3 md:flex-row md:items-end"
          >
            <AirportField
              id={`${base}-from-${index}`}
              label={`Leg ${index + 1} from`}
              value={leg.from}
              airports={airports}
              onChange={(value) => update(index, { from: value })}
            />
            <AirportField
              id={`${base}-to-${index}`}
              label={`Leg ${index + 1} to`}
              value={leg.to}
              airports={airports}
              onChange={(value) => update(index, { to: value })}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor={`${base}-date-${index}`} className="text-muted text-sm">
                {`Leg ${index + 1} date`}
              </label>
              <input
                id={`${base}-date-${index}`}
                type="date"
                className={FIELD}
                value={leg.date}
                onChange={(event) => update(index, { date: event.target.value })}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => remove(index)}
              disabled={legs.length <= 1}
              aria-label={`Remove leg ${index + 1}`}
            >
              Remove leg
            </Button>
          </li>
        ))}
      </ol>

      {touched && reasons.length > 0 ? (
        <ul role="alert" className="text-warning-500 flex flex-col gap-1 text-sm">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="secondary"
          onClick={add}
          disabled={legs.length >= MAX_CUSTOM_LEGS}
        >
          Add leg
        </Button>
        {onSearch ? (
          <Button
            type="button"
            onClick={() => {
              setTouched(true);
              if (reasons.length === 0) onSearch({ legs });
            }}
          >
            Search this trip
          </Button>
        ) : null}
      </div>
    </section>
  );
}
