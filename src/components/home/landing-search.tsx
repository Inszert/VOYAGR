import { Button, Icon } from '@/components/ui';
import { readForm, type SearchFormProps } from '@/components/search/search-form';
import { SearchFieldGroup } from '@/components/search/search-fields';
import { MoreOptionsPanel } from '@/components/discovery/more-options-panel';
import type { AirportSuggestion } from '@/search/destination-names';
import type { LandingPreset } from '@/discovery/landing-presets';
import { DepartureLine, departureCodes } from '@/components/search/departure-line';
import { TrackedLink } from './tracked-link';
import { JourneyChoice } from './journey-choice';

/**
 * The landing page's search: From and To as chips, dates (or Flexible), travellers, one big button,
 * and three quick starts under it.
 *
 * The same GET form, with the same field names, as every other search on the site, so a submit is
 * a complete search and it carries on to Explore (the page does that redirect). The fields the
 * landing does not show - nights, budget, currency - sit inside a closed "More options" fold, so
 * they still submit with the form and nothing is defaulted out of sight.
 */

export interface LandingSearchProps extends SearchFormProps {
  airports: readonly AirportSuggestion[];
  today: string;
  destinationsHint: string;
  destinationsDefault: string;
  carry?: Readonly<Record<string, string>>;
  presets: readonly LandingPreset[];
}

export function LandingSearch({
  values,
  defaults = {},
  errors = {},
  airports,
  today,
  destinationsHint,
  destinationsDefault,
  carry = {},
  presets,
}: LandingSearchProps) {
  const form = readForm(values, { ...defaults, destinations: destinationsDefault }, today);
  const view = values.view === 'flight' ? 'flight' : 'trip';

  return (
    <section aria-labelledby="compact-search-heading" className="stage-scope">
      <h2 id="compact-search-heading" className="sr-only">
        Search for a trip
      </h2>

      {errors.form ? (
        <p role="alert" className="text-critical-ink mb-2 text-sm">
          {errors.form}
        </p>
      ) : null}

      <form
        method="get"
        action="/explore"
        data-landing-search
        className="flex flex-col gap-2 sm:gap-3"
      >
        <input type="hidden" name="view" value={view} />
        {Object.entries(carry).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}

        <JourneyChoice
          places={airports.map((airport) => ({ code: airport.code, name: airport.name }))}
        />

        <div className="voyagr-search rounded-[20px] p-2">
          <SearchFieldGroup
            form={form}
            errors={errors}
            airports={airports}
            today={today}
            destinationsHint={destinationsHint}
            values={values}
            multiPlace
          />
        </div>

        <DepartureLine codes={departureCodes(form.value('origins'))} airports={airports} />

        <Button
          type="submit"
          variant="cta"
          className="h-12 w-full rounded-(--radius-pill) px-6 text-base font-medium sm:h-14"
        >
          Search trips
          <Icon name="arrow-right" size={1} className="size-[18px]" />
        </Button>

        <details className="group/more">
          <summary className="border-hairline text-muted hover:text-text hover:border-border-strong ease-standard duration-quick focus-visible:outline-accent-ink inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-(--radius-pill) border px-3.5 text-[13px] transition-colors select-none [&::-webkit-details-marker]:hidden">
            <Icon
              name="plus"
              size={1}
              className="ease-standard duration-settled size-[14px] transition-transform group-open/more:rotate-45"
            />
            More options
          </summary>
          <MoreOptionsPanel form={form} errors={errors} idPrefix="more-landing" />
        </details>
      </form>

      <nav aria-label="Quick starts" className="mt-3">
        <ul className="flex flex-wrap gap-2">
          {presets.map((preset) => (
            <li key={preset.id}>
              <TrackedLink
                event="preset_click"
                href={`/?${preset.query}`}
                scroll={false}
                className="border-hairline text-ink hover:border-border-strong hover:bg-field ease-standard duration-quick focus-visible:outline-accent-ink inline-flex min-h-11 items-center rounded-(--radius-pill) border px-4 text-[14px] transition-colors"
              >
                {preset.label}
              </TrackedLink>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}
