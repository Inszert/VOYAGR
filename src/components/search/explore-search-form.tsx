import { SearchFieldGroup } from '@/components/search/search-fields';
import { readForm } from '@/components/search/search-form';
import type { SearchFormErrors } from '@/search/schema';
import { LiveSearchForm } from '@/components/search/live-search';
import { OWNED_FIELDS } from '@/components/search/live-fields';
import type { AirportSuggestion } from '@/search/destination-names';
import { DESTINATION_MISSING_MESSAGE, PLACE_LIMIT_FIELD } from '@/search/place-list';

/**
 * The explorer's search: Discover's questions, applied where the results are.
 *
 * The fields are `SearchFieldGroup`, the same component Discover's panel is
 * made of, so From and To with airport suggestions, Anywhere, every way of
 * widening the dates, the month and trip length of a month search, the trip
 * length limit and the travellers are the same controls with the same names. Only
 * the wrapper differs: this form applies a change to the address, and its
 * button runs the same search Enter does.
 */
export function ExploreSearchForm({
  label,
  values,
  submitted,
  airports,
  today,
  errors = {},
  airportCodes,
  defaults,
}: {
  label: string;
  values: Record<string, string | undefined>;
  submitted: Record<string, string | undefined>;
  airports: readonly AirportSuggestion[];
  today: string;
  errors?: SearchFormErrors;
  airportCodes: readonly string[];
  defaults: Record<string, string>;
}) {
  const form = readForm(values, defaults, today);

  // From and both dates are set but To is empty: say so in words beside To, rather
  // than leaving a form that quietly does nothing.
  const blankTo =
    !(submitted.destinations ?? '').trim() &&
    Boolean((submitted.origins ?? '').trim()) &&
    Boolean(submitted.departureDate) &&
    Boolean(submitted.returnDate);
  const shownErrors: SearchFormErrors =
    blankTo && !errors.destinations
      ? { ...errors, destinations: DESTINATION_MISSING_MESSAGE }
      : errors;

  return (
    <LiveSearchForm
      action="/explore"
      label={label}
      airportCodes={airportCodes}
      className="flex flex-col gap-3"
    >
      {Object.entries(values).map(([name, value]) =>
        typeof value === 'string' &&
        name !== 'edit' &&
        name !== PLACE_LIMIT_FIELD &&
        !OWNED_FIELDS.includes(name) ? (
          <input key={name} type="hidden" name={name} value={value} />
        ) : null,
      )}
      <SearchFieldGroup
        form={form}
        errors={shownErrors}
        multiPlace
        airports={airports}
        today={today}
        destinationsHint="Anywhere we can price, or type airport codes."
        destinationsValue={submitted.destinations ?? ''}
        datesRequired
        values={values}
        stacked
      />
    </LiveSearchForm>
  );
}
