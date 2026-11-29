import { Container, Icon } from '@/components/ui';
import {
  demoDataSentence,
  type DataProvenance,
  type SourceAttribution,
} from '@/core/trip/provenance';
import type { AirportSuggestion } from '@/search/destination-names';
import type { SearchFormErrors } from '@/search/schema';
import { LandingSearch } from '@/components/home/landing-search';
import { LandingMemory } from '@/components/home/landing-memory';
import type { LandingPreset } from '@/discovery/landing-presets';
import { PriceLegend } from './price-legend';
import { StageSlot } from './stage-slot';
import { StageSync } from './stage-sync';
import type { StageData } from './stage-store';
import { HeroMetrics } from './hero-metrics';

/**
 * The stage: the first screen of the product.
 *
 * Composition, not behaviour. The planet is centred and large behind the
 * headline, the search is one glass bar pinned to the bottom, and a rail of
 * live destinations runs down the right edge. Every piece here is
 * server-rendered except the globe and the rail's conversation with it, and
 * every piece is a form or a link, so the stage is fully operable before the
 * globe draws.
 *
 * The page is night from here to the footer - see the tokens in
 * `globals.css`. What the stage adds on top of that is the sky the planet
 * hangs in: two soft washes and a ruled field, no imagery, no request.
 */

export interface DiscoveryStageProps {
  /** What the persistent globe should show while this page is open. */
  globe: StageData;
  /**
   * Remounts the compact form when the search changes. Only the form: its
   * inputs are uncontrolled, and a navigation from a lens or a chip would
   * otherwise leave them showing the previous search. The globe has no key,
   * so a selection is a flight over the globe already there.
   */
  formKey: string;
  today: string;
  values: Readonly<Record<string, string | undefined>>;
  /** Defaults for the compact form: the traveller's, plus dates not in the past. */
  defaults: Readonly<Record<string, string>>;
  /** Defaults for the lenses, which keep the window form so a lens's nights still apply. */
  lensDefaults: Readonly<Record<string, string>>;
  errors: SearchFormErrors;
  destinationsDefault: string;
  destinationsHint: string;
  /** Query parameters the search carries through. */
  carry: Readonly<Record<string, string>>;
  provenance: DataProvenance;
  /** Who supplied each part, so the caption can say which prices are real. */
  sources?: readonly SourceAttribution[];
  /** What the globe is lit for, said in words beside it. */
  season: { readonly description: string; readonly month: string };
  /** Every airport the catalogue knows, for the search suggestions. */
  airports: readonly AirportSuggestion[];
  /** The three quick starts under the search. */
  presets: readonly LandingPreset[];
  /** The origin the server drew into the form, so the browser can tell whether to change it. */
  serverOrigin: string;
  /** True when that origin is the home airport the visitor saved, so it is not a blank to guess at. */
  hasSavedOrigin: boolean;
  /** True when the stage sits above results, so the copy can be shorter. */
  searched: boolean;
  action: '/' | '/explore';
}

/** A phone's first screen has to hold the Search button, so it gets the promise in one breath. */
const PROMISE_SHORT = 'Flights, hotel and airport transfer, priced together before you book.';

const PROMISE =
  'Flights, a hotel and the ride from the airport, priced together, so you see what the whole trip costs before you book anything.';

export function DiscoveryStage({
  globe,
  formKey,
  today,
  values,
  defaults,
  errors,
  destinationsDefault,
  destinationsHint,
  carry,
  provenance,
  sources = [],
  season,
  airports,
  presets,
  serverOrigin,
  hasSavedOrigin,
  searched,
}: DiscoveryStageProps) {
  return (
    /*
      `overflow-x-clip`, not `overflow-hidden`.

      The planet is meant to run off the sides of the viewport and carry on
      under whatever is below - the one thing it must never look like is a
      picture in a frame. Clipping only the horizontal axis stops a globe that
      bleeds sideways from adding a horizontal scrollbar, while leaving it free
      to overflow downwards.
    */
    <section
      aria-labelledby="stage-heading"
      // The globe is mounted before this section, so this section paints over it and would
      // take every press meant for the planet. Pointer events pass through it; what has to
      // be pressable (the hero's copy and search, and everything below the hero) opts back in.
      className="text-text pointer-events-none relative -mt-[72px] overflow-x-clip"
    >
      {/*
        Space, and the light the planet is sitting in: ambient, no edge. The
        glow is centred where the globe hangs - the middle of the hero.
      */}
      <div
        aria-hidden="true"
        className="voyagr-sky pointer-events-none absolute inset-0 -z-10"
        style={{ '--sky-x': '50%', '--sky-y': '48%' } as React.CSSProperties}
      />

      {/* The ruled field, for the dark to be a surface rather than an absence. */}
      <div aria-hidden="true" className="voyagr-grid pointer-events-none absolute inset-0 -z-10" />

      {/*
        The stage. The planet is behind the words and the form, on the right of a wide screen and
        under the form on a phone. `data-hero` is what the globe measures its visibility against:
        the idle turn and the arcs' light stop when less than a fifth of it is on screen. The hero
        grows with its content (a phone's stacked form is taller than the screen), and the planet's
        box is the hero itself, so it never shifts the layout: it is absolutely placed.
      */}
      <StageSlot
        variant="stage"
        data-hero
        className="group/hero relative min-h-[calc(100svh-var(--hero-top,0px))] pt-[calc(var(--hero-top,0px)+72px)] lg:overflow-clip"
      >
        <HeroMetrics />

        {/* The planet is not here: one globe lives above this page and the explorer. See `stage-host.tsx`. */}
        <StageSync data={globe} />
        <LandingMemory
          serverOrigin={serverOrigin}
          hasOriginInUrl={Boolean(values.origins)}
          hasSavedOrigin={hasSavedOrigin}
        />

        {/* Dark behind the words wherever the planet comes under them: a scrim, not a panel. */}
        <div
          aria-hidden="true"
          className="voyagr-hero-scrim pointer-events-none absolute inset-0 z-[1]"
        />

        <Container
          size="wide"
          className="pointer-events-none relative z-10 flex flex-col gap-2 pt-0 pb-20 sm:gap-4 sm:pt-6 lg:pb-14"
        >
          <div
            data-globe-overlay
            className="flex max-w-[46rem] flex-col gap-2 group-has-[[aria-haspopup=dialog][aria-expanded=true]]/hero:pointer-events-none sm:gap-4"
          >
            <h1
              id="stage-heading"
              className="stage-rise max-w-[22ch] text-[1.875rem] leading-[1.06] tracking-[-0.03em] text-balance sm:text-[3rem] lg:text-[3.25rem]"
              style={{ '--stage-delay': '0ms' } as React.CSSProperties}
            >
              {searched ? (
                <>
                  Your trips, <span className="text-accent-ink">on the map</span>
                </>
              ) : (
                <>
                  See where you can go, priced as a{' '}
                  <span className="text-accent-ink">whole trip</span>
                </>
              )}
            </h1>
            <p
              className="stage-rise text-ink-muted max-w-[38rem] text-sm leading-snug sm:text-[16px] sm:leading-[1.5]"
              style={{ '--stage-delay': '40ms' } as React.CSSProperties}
            >
              <span className="sm:hidden">{PROMISE_SHORT}</span>
              <span className="hidden sm:inline">{PROMISE}</span>
            </p>
          </div>

          <div
            data-globe-overlay
            className="stage-rise pointer-events-auto w-full max-w-[46rem]"
            style={{ '--stage-delay': '80ms' } as React.CSSProperties}
          >
            <LandingSearch
              key={formKey}
              values={values}
              defaults={defaults}
              errors={errors}
              destinationsDefault={destinationsDefault}
              destinationsHint={destinationsHint}
              carry={carry}
              airports={airports}
              today={today}
              presets={presets}
            />
          </div>

          {/* The tiers the pins on the globe are coloured by, in words and shapes. */}
          <PriceLegend className="pointer-events-auto static flex" />

          {/*
            One line at the weight of a caption. Where the sun stands this month hangs off the
            globe glyph, as its title for a pointer and in the accessibility tree for everyone else.
            A demo price is said to be demo; a real one is never called demo.
          */}
          <p className="text-dim flex flex-wrap items-center gap-x-2 text-[12px]">
            <span
              tabIndex={0}
              title={season.description}
              className="focus-visible:outline-accent-ink inline-flex min-h-6 items-center rounded-full"
            >
              <Icon name="globe" size={1} className="size-[13px]" />
              <span className="sr-only">{season.description}</span>
            </span>
            {provenance === 'mock' ? (
              <span>
                {demoDataSentence(sources) ??
                  'Every price on the globe is demo data from fixtures, not a real offer.'}
              </span>
            ) : null}
          </p>
        </Container>
      </StageSlot>
    </section>
  );
}
