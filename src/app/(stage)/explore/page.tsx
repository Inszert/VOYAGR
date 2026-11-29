import type { Metadata } from 'next';
import Link from 'next/link';
import { Container, Icon, UpdatedAgo } from '@/components/ui';
import { ExploreSearchForm } from '@/components/search/explore-search-form';
import { DepartureLine, departureCodes } from '@/components/search/departure-line';
import { LiveResults } from '@/components/search/live-search';
import { ANYWHERE, isAnywhere, parsePartWeights, chosenTripLengthSummary } from '@/search/schema';
import { DEFAULT_PART_WEIGHTS } from '@/core/trip/scoring';
import { PartWeightsControl } from '@/components/search/part-weights';
import { SearchPreferences } from '@/components/search/search-preferences';
import { format } from '@/core/money';
import { getCurrentUser } from '@/auth/current-user';
import { getRepositories } from '@/db';
import { countryNameFor } from '@/lib/destination-media';
import { shortDate } from '@/lib/display-date';
import { redirect } from 'next/navigation';
import { wasSubmitted } from '@/discovery/load-stage';
import { DestinationRail } from '@/components/discovery/destination-rail';
import { DestinationCard } from '@/components/home/destination-card';
import { toHomeCard } from '@/components/home/card-data';
import destinationImages from '../../../../public/img/destinations/manifest.json';
import { PriceLegend } from '@/components/discovery/price-legend';
import { EXPLORE_SLOT_CLASS, StageSlot } from '@/components/discovery/stage-slot';
import { StageSync } from '@/components/discovery/stage-sync';
import { StageControls } from '@/components/discovery/stage-controls';
import { Suspense } from 'react';
import { StageStatus } from '@/components/discovery/stage-status';
import { stageNoticeText } from '@/discovery/stage-notice';
import { withDeadlineOr } from '@/lib/deadline';
import { findHubSaving } from '@/search/hub-saving';
import { SearchResults } from '@/components/search/search-results';
import { returnAirportOptions } from '@/search/return-airport-options';
import { BestOptionsBlock } from '@/components/search/best-options-block';
import { BEST_OPTIONS_BUDGET_MS, type BestOptionsLoad } from '@/search/best-options-loader';
import {
  bestOptionsAvailable,
  loadBestOptionsForPage,
  loadStoredBestOptionsForPage,
  loadCountryPricesForPage,
  loadStoredCountryPricesForPage,
} from '@/search/best-options-runtime';
import { countryPricesFromOffers, type CountryPricesLoad } from '@/search/country-prices';
import type { CountryPriceOffer } from '@/core/country-prices';
import { findCountryByIso2 } from '@/discovery/countries';
import type { CountryRow } from '@/components/discovery/destination-rail';
import { WhatToDo, WhatToDoPlaceView } from '@/components/search/what-to-do';
import { resolveDestinationNames } from '@/search/destination-names';
import { FlexDatesSection, loadFlexForTrip } from '@/components/search/flex-dates-section';
import { loadExploreFlex } from '@/search/explore-flex';
import { SaveSearchForm } from '@/components/watches/save-search-form';
import { saveSearchAction } from '@/app/actions/watches';
import { firstValues, loadStagePage } from '@/discovery/load-stage';
import { airportCodesIn } from '@/discovery/live-search';
import { withQuery } from '@/discovery/stage-data';
import { imageryUrlFor, resolveImagery } from '@/providers/imagery';
import { getActiveDataSource } from '@/providers/request-source';
import { loadStayLinksForTrips } from '@/search/stays/stay-links';
import { offersForTrip } from '@/booking/partners';
import { TripExtras } from '@/components/partners';
import {
  COUNTRIES_DETAIL_URL,
  COUNTRIES_URL,
  ICE_URL,
  LAND_URL,
  PLACES_URL,
  PHYSICAL_URL,
  CITY_LIGHTS_URL,
  COASTLINE_URL,
} from '@/discovery/stage-data';

/**
 * The explorer: where a trip is actually searched for.
 *
 * Discover is the front door; every search submitted there, and every lens,
 * lands here with the same query. The globe keeps its full height until a
 * search has run, then steps down so the results - the thing just asked for -
 * start above the fold's second screen rather than below a planet.
 */

/** What each extra (imagery, stay links, trips, hub saving, month prices) may take, side by side. */
const EXTRAS_BUDGET_MS = 1500;

export const metadata: Metadata = {
  title: 'Explore',
};

/**
 * Best options, stored rows first. The stored read starts beside the live-capable one; when the
 * live part is late or fails, the page shows what storage has instead of nothing. The live part
 * only adds to it.
 */
async function loadBestOptionsWithStoredFloor(
  request: Parameters<typeof loadBestOptionsForPage>[0],
): Promise<BestOptionsLoad | null> {
  const storedRead = withDeadlineOr<BestOptionsLoad | null>(
    loadStoredBestOptionsForPage(request),
    EXTRAS_BUDGET_MS,
    'stored best options',
    null,
  ).then((read) => read.value);
  const liveRead = await withDeadlineOr<BestOptionsLoad | null>(
    loadBestOptionsForPage(request),
    BEST_OPTIONS_BUDGET_MS + 500,
    'best options',
    null,
  );
  return liveRead.value ?? (await storedRead);
}

/**
 * A starting name for a saved search.
 *
 * Built from what the user actually asked for, so the name means something
 * the moment they see it rather than being "Saved search 3".
 */
function suggestedSearchName(values: Record<string, string | undefined>): string {
  const destinations = (values.destinations ?? '').trim();
  const from = (values.earliestDeparture ?? values.departureDate ?? '').slice(0, 7);

  if (destinations && from) return `${destinations} in ${from}`;
  return destinations || 'Saved search';
}

/** The To field says Anywhere, so there is no list of named places to rank. */
function anywhereAsked(values: Record<string, string | undefined>): boolean {
  return isAnywhere(values.destinations);
}

const AIRPORT = /^[A-Z]{3}$/;
const DATE_WINDOW = /^(d{4}-d{2}-d{2})..(d{4}-d{2}-d{2})$/;

/**
 * The trip the strip moves, when there is exactly one to move.
 *
 * One place, one origin, and a set of dates: the picked window if there is one,
 * otherwise the dates of the best trip the search found. Anything wider is a
 * search across places or days, and a strip about "these dates" would have no
 * dates to be about.
 */
function flexTrip(
  values: Record<string, string | undefined>,
  outcome: {
    results: readonly { candidate: { dates: { departureDate: string; returnDate: string } } }[];
  } | null,
  currency: string | undefined,
): {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate: string;
  currency: string;
  passengers: number;
  hrefTemplate: string;
} | null {
  const codes = (value: string | undefined) =>
    (value ?? '')
      .split(/[,s]+/)
      .map((code) => code.toUpperCase())
      .filter(Boolean);

  const destinations = codes(values.destinations);
  const origin = codes(values.origins)[0];
  const destination = destinations[0];
  if (destinations.length !== 1 || !origin || !destination) return null;
  if (!AIRPORT.test(origin) || !AIRPORT.test(destination)) return null;

  const picked = DATE_WINDOW.exec(values.fDates ?? '');
  const best = outcome?.results[0]?.candidate.dates;
  const departureDate = picked?.[1] ?? best?.departureDate;
  const returnDate = picked?.[2] ?? best?.returnDate;
  if (!departureDate || !returnDate) return null;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string' && value !== '' && key !== 'fDates') params.set(key, value);
  }
  params.set('flexibility', 'exact');
  params.set('departureDate', '__DEPARTURE__');
  params.set('returnDate', '__RETURN__');

  const passengers = Number(values.passengers ?? 1);

  return {
    origin,
    destination,
    departureDate,
    returnDate,
    currency: currency ?? 'EUR',
    passengers: Number.isSafeInteger(passengers) && passengers > 0 ? passengers : 1,
    hrefTemplate: `/explore?${params.toString()}`,
  };
}

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const submitted = firstValues(await searchParams);
  // An empty "To" is a search anywhere: "Anywhere" is only the field's
  // placeholder, so the word is never a value and is filled in here instead.
  const values =
    wasSubmitted(submitted) && !submitted.destinations?.trim()
      ? { ...submitted, destinations: ANYWHERE }
      : submitted;
  const page = await loadStagePage(values, '/explore');
  // What the live search may take for a finished place without a pick.
  const airportCodes = page.airports.map((airport) => airport.code);
  const { stage } = page;

  // A search this page cannot run is fixed where the form is.
  if (wasSubmitted(values) && Object.keys(page.errors).length > 0) {
    redirect(
      `/?${new URLSearchParams(
        Object.entries({ ...values, edit: '1' }).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ).toString()}`,
    );
  }

  /*
   * Decoration and extras never hold the page. They run side by side, each on its own clock
   * (EXTRAS_BUDGET_MS), so the slowest of them costs the page that much once, after the stage's
   * own 4 s - never the sum. None of them may reach Kiwi: the month strip reads stored prices only.
   */
  const topTrip = page.outcome?.results[0]?.candidate;
  const strip = page.outcome
    ? flexTrip(values, page.outcome, page.outcome.diagnostics.plan.currency)
    : null;
  /*
   * Best options: one row per origin to destination pair. Only for a search with named places and
   * more than one pair, on real Kiwi prices. Read from storage first; a live check is bounded by
   * the loader's own budget and its per-visit cap, so this never holds the page longer than the rest.
   */
  const bestPlaces =
    page.profile && !anywhereAsked(values) ? airportCodesIn(values.destinations) : [];
  const bestRequest =
    page.profile &&
    bestPlaces.length > 0 &&
    page.profile.origins.length * bestPlaces.length > 1 &&
    bestOptionsAvailable(page.dataSource.effective)
      ? {
          origins: page.profile.origins,
          destinations: bestPlaces,
          earliestDeparture: page.profile.earliestDeparture,
          latestReturn: page.profile.latestReturn,
          minNights: page.profile.minNights,
          maxNights: page.profile.maxNights,
          passengers: page.profile.passengers,
          currency: page.profile.maxBudget.currency,
        }
      : null;
  // Anywhere with no country: stored prices first, then live within the loader's own cap.
  const countryRequest =
    page.awaitingCountry && page.profile && bestOptionsAvailable(page.dataSource.effective)
      ? {
          origins: page.profile.origins,
          earliestDeparture: page.profile.earliestDeparture,
          latestReturn: page.profile.latestReturn,
          minNights: page.profile.minNights,
          maxNights: page.profile.maxNights,
          passengers: page.profile.passengers,
          currency: page.profile.maxBudget.currency,
        }
      : null;
  const [
    imagesRead,
    stayLinks,
    planTrips,
    hubSaving,
    flexRead,
    bestOptions,
    countryLoad,
    countryStored,
  ] = await Promise.all([
    withDeadlineOr(
      resolveImagery(stage.cards.map((card) => card.point.destination)),
      EXTRAS_BUDGET_MS,
      'imagery',
      new Map<string, never>(),
    ).then((read) => read.value),
    // Only trips with no priced stay get one; see `loadStayLinksForTrips`.
    page.outcome
      ? withDeadlineOr(
          getActiveDataSource().then((source) =>
            loadStayLinksForTrips(
              [...page.outcome!.results, ...page.outcome!.nearMisses].map((trip) => trip.candidate),
              source.effective,
            ),
          ),
          EXTRAS_BUDGET_MS,
          'stay links',
          undefined,
        ).then((read) => read.value)
      : Promise.resolve(undefined),
    // "Add to my plan" is offered only to somebody signed in, with their own trips to choose from.
    page.outcome
      ? withDeadlineOr(
          getCurrentUser().then(async (user) =>
            user
              ? (await getRepositories().trips.listForUser(user.id)).map((trip) => ({
                  id: trip.id,
                  name: trip.name,
                }))
              : null,
          ),
          EXTRAS_BUDGET_MS,
          'trips',
          null,
        ).then((read) => read.value)
      : Promise.resolve(null),
    // A cheaper nearby airport, from stored prices only: this render never asks the MCP.
    topTrip
      ? withDeadlineOr(
          findHubSaving({
            origin: topTrip.origin,
            destination: topTrip.destination,
            departureDate: topTrip.dates.departureDate,
            returnDate: topTrip.dates.returnDate,
            adults: topTrip.passengers,
            currency: topTrip.flight.price.currency,
            requestedFlightMinor: topTrip.flight.price.amount,
            offers: getRepositories().kiwiOffers,
          }),
          EXTRAS_BUDGET_MS,
          'hub saving',
          null,
        ).then((read) => read.value)
      : Promise.resolve(null),
    // Month prices: stored only, bounded, and at most one line when any is missing.
    loadExploreFlex(strip ? () => loadFlexForTrip(strip, { storedOnly: true }) : null),
    bestRequest ? loadBestOptionsWithStoredFloor(bestRequest) : Promise.resolve(null),
    countryRequest
      ? withDeadlineOr<CountryPricesLoad | null>(
          loadCountryPricesForPage(
            countryRequest,
            page.countryPrices.map((row) => row.cheapest),
          ),
          BEST_OPTIONS_BUDGET_MS + 500,
          'country prices',
          null,
        ).then((read) => read.value)
      : Promise.resolve<CountryPricesLoad | null>(null),
    // Storage alone, so the list survives a live check that did not finish in time.
    countryRequest
      ? withDeadlineOr<CountryPriceOffer[]>(
          loadStoredCountryPricesForPage(countryRequest),
          EXTRAS_BUDGET_MS,
          'stored country prices',
          [],
        ).then((read) => read.value)
      : Promise.resolve<CountryPriceOffer[]>([]),
  ]);
  const countryRows: CountryRow[] = [];
  const storedCountries = countryPricesFromOffers([
    ...page.countryPrices.map((row) => row.cheapest),
    ...countryStored,
  ]);
  for (const row of countryLoad?.countries ?? storedCountries) {
    const country = findCountryByIso2(row.country);
    if (!country) continue;
    countryRows.push({
      adm0: country.adm0,
      name: country.name,
      priceLabel: format(row.cheapest.total),
      places: row.airports,
      href: `/explore?${withQuery(values, { country: country.adm0 })}`,
    });
  }
  const images = imagesRead;
  const query = new URLSearchParams(
    Object.entries(values).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  ).toString();

  const countries = new Map<string, string>();
  if (page.outcome) {
    for (const trip of [...page.outcome.results, ...page.outcome.nearMisses]) {
      const code = trip.candidate.destination;
      const name = countries.has(code) ? null : countryNameFor(code);
      if (name) countries.set(code, name);
    }
  }

  const railCards = stage.cards.map((card) => ({
    ...card,
    image: images.get(card.point.destination) ?? null,
  }));

  // Every place except the ones the results above already are.
  const searchedCodes = new Set(
    page.outcome
      ? [...page.outcome.results, ...page.outcome.nearMisses].map(
          (trip) => trip.candidate.destination,
        )
      : [],
  );
  const otherCards = railCards
    .filter((card) => !searchedCodes.has(card.point.destination))
    .map((card) => toHomeCard(card, destinationImages as Record<string, { blur: string }>));

  /*
   * Anywhere is a path, not a search: a country, then one of its airports, then its trips.
   * `picking` is the middle step: the country's airports are searched and priced, and the trips
   * wait for the visitor to choose one.
   */
  const anywhereSearch = isAnywhere(values.destinations);
  const picking =
    page.outcome !== null && stage.country !== null && anywhereSearch && !page.filters?.destination;
  const chosenInCountry =
    page.outcome !== null &&
    stage.country !== null &&
    anywhereSearch &&
    Boolean(page.filters?.destination);
  // Choosing a country keeps the search it came from.
  const countryCarry = page.awaitingCountry
    ? Object.fromEntries(
        Object.entries(values).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[1] !== '' && entry[0] !== 'country',
        ),
      )
    : page.carry;

  return (
    <div className="flex flex-col">
      <section
        aria-labelledby="explore-heading"
        // The globe is mounted before this section, so the section paints over it. Pointer
        // events pass through; the copy column below opts back in.
        className="text-text pointer-events-none relative -mt-[72px] overflow-x-clip pt-[72px]"
      >
        <div
          aria-hidden="true"
          className="voyagr-sky pointer-events-none absolute inset-0 -z-10"
          style={{ '--sky-x': '50%', '--sky-y': '56%' } as React.CSSProperties}
        />

        <div
          aria-hidden="true"
          className="voyagr-grid pointer-events-none absolute inset-0 -z-10"
        />

        {/*
          The heading and the search, side by side.

          This is the page that searches: Discover hands every submitted
          search on to here, lenses included. The form is the same compact
          one, submitting to this page, so a changed search is a navigation
          that keeps the globe and the results in step.
        */}
        {/*
          The search on the left, the planet on the right - the same
          composition as Discover, so moving from one to the other is moving
          further into the same place rather than onto another website.

          The globe keeps its column rather than spanning the viewport: in a
          column the sphere and its atmosphere have room on every side, and
          the search is beside what it changes instead of above it.
        */}
        <Container
          size="wide"
          className="pointer-events-none grid grid-cols-[minmax(0,1fr)] items-center gap-6 pt-6 pb-8 lg:grid-cols-[minmax(0,31rem)_minmax(0,1fr)] lg:items-start"
        >
          <div className="pointer-events-auto flex min-w-0 flex-col gap-5">
            <div>
              <h1
                id="explore-heading"
                className="font-display text-display-sm sm:text-display-md text-balance"
              >
                {page.outcome ? (
                  <>
                    Your trips, <span className="text-tint-ink">on the map.</span>
                  </>
                ) : (
                  <>
                    Explore the world, <span className="text-tint-ink">priced.</span>
                  </>
                )}
              </h1>
              {/* Four pixels under a forty-pixel heading is not a gap. */}
              <p className="text-stage-ink-muted mt-3 max-w-xl text-sm">
                {page.outcome
                  ? 'Every trip below is also a chip on the globe. Narrow them, compare the dates, or open one and build it your way.'
                  : 'Click a country to look inside it. Drag to turn the globe, scroll to zoom.'}
              </p>
              {page.outcome ? null : (
                <UpdatedAgo ageMs={page.updatedAgeMs} className="text-stage-ink-muted mt-2" />
              )}
              <StageStatus
                notice={page.unpriced ? null : page.notice}
                localMode={page.localMode}
                className="mt-2"
              />
            </div>

            {bestOptions && !picking ? (
              <BestOptionsBlock
                candidates={bestOptions.candidates}
                pairs={bestOptions.pairs}
                now={bestOptions.now}
                query={query}
                summary={bestOptions.summary}
                checkingOrigins={bestOptions.checkingOrigins}
                returnAirports={returnAirportOptions(
                  bestOptions.pairs.flatMap((pair) => [pair.origin, pair.destination]),
                )}
                places={Object.fromEntries(
                  stage.cards.map((card) => {
                    const image = images.get(card.point.destination) ?? null;
                    return [
                      card.point.destination,
                      {
                        name: card.point.name,
                        image: image
                          ? {
                              url: imageryUrlFor(card.point.destination),
                              width: image.width,
                              height: image.height,
                              credit: image.credit,
                            }
                          : null,
                      },
                    ];
                  }),
                )}
                selected={
                  page.filters?.origin && page.filters.destination
                    ? { origin: page.filters.origin, destination: page.filters.destination }
                    : null
                }
              />
            ) : null}

            {/*
              No form here. The search is stated in one line, and changing it
              opens Discover's form already filled in with it.
            */}
            {page.profile ? (
              <div className="border-border flex flex-col gap-3 border-y py-4">
                {/*
                  The four things people change most, applied as they change:
                  a new address, the same page, the same globe. Everything
                  else about the search rides along as it was, and "Change
                  search" below still opens every option.
                */}
                <ExploreSearchForm
                  label="Change this search"
                  values={values}
                  submitted={submitted}
                  airports={page.airports}
                  today={page.today}
                  errors={page.errors}
                  airportCodes={airportCodes}
                  defaults={{
                    origins: page.profile.origins.join(', '),
                    departureDate: page.profile.earliestDeparture,
                    returnDate: page.profile.latestReturn,
                    passengers: String(page.profile.passengers),
                  }}
                />
                <PartWeightsControl values={parsePartWeights(values) ?? DEFAULT_PART_WEIGHTS} />
                <Suspense fallback={null}>
                  <SearchPreferences />
                </Suspense>
                <p className="text-ink flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="text-ink-muted tabular-nums">
                    {shortDate(page.profile.earliestDeparture)} to{' '}
                    {shortDate(page.profile.latestReturn)}
                  </span>
                  <span className="text-ink-muted">
                    {chosenTripLengthSummary(
                      values,
                      page.profile.minNights,
                      page.profile.maxNights,
                    )}
                  </span>
                  <span className="text-ink-muted tabular-nums">
                    up to {format(page.profile.maxBudget)}
                  </span>
                </p>
                <a
                  href={`/?${query}&edit=1`}
                  className="text-tint-ink inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
                >
                  Change search
                  <Icon name="arrow-right" size={0.9} />
                </a>
              </div>
            ) : (
              <div className="border-border flex flex-col gap-3 border-y py-4">
                <p className="text-ink-muted text-sm">
                  No search yet. Choose where from and when, and the trips will be priced here.
                </p>
                <ExploreSearchForm
                  label="Start a search"
                  values={values}
                  submitted={submitted}
                  airports={page.airports}
                  today={page.today}
                  errors={page.errors}
                  airportCodes={airportCodes}
                  defaults={{ origins: '', departureDate: '', returnDate: '', passengers: '2' }}
                  countryChoice={
                    stage.country && stage.countryDestinations.length > 0
                      ? { destinations: page.destinationsDefault, hint: page.destinationsHint }
                      : undefined
                  }
                />
                <Link
                  href="/"
                  className="text-tint-ink inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
                >
                  Start a search on Discover
                  <Icon name="arrow-right" size={0.9} />
                </Link>
              </div>
            )}
          </div>

          {/*
            The planet's box. The globe itself is mounted once above this page
            and the front page (see `(stage)/layout.tsx`); this is only where it
            should sit, and what it should show.
          */}
          <StageSlot variant="explorer" className={EXPLORE_SLOT_CLASS}>
            {stage.chips.some((chip) => chip.label && chip.tier) ? <PriceLegend /> : null}
            <StageSync
              data={{
                chips: stage.chips,
                origins: stage.originPoints.map((origin) => ({
                  code: origin.code,
                  name: origin.name,
                  position: origin.position,
                })),
                routes: stage.routes,
                points: stage.pointsGeoJson,
                landUrl: LAND_URL,
                iceUrl: ICE_URL,
                placesUrl: PLACES_URL,
                countriesUrl: COUNTRIES_URL,
                countriesDetailUrl: COUNTRIES_DETAIL_URL,
                physicalUrl: PHYSICAL_URL,
                cityLightsUrl: CITY_LIGHTS_URL,
                coastlineUrl: COASTLINE_URL,
                seasonDate: page.season.date,
                regionsUrl: stage.regionsUrl,
                provenance: page.provenance,
                sources: page.sources,
                countryCounts: stage.countryCounts,
                selectedCountry: stage.country
                  ? { adm0: stage.country.adm0, name: stage.country.name, bbox: stage.country.bbox }
                  : null,
                navigation: page.navigation,
              }}
            />
          </StageSlot>
        </Container>
      </section>

      {page.outcome && page.profile && page.filters && !picking ? (
        /*
         * The results, in the stage's palette.
         *
         * `stage-scope` remaps the semantic tokens so every component inside
         * keeps its own contrast pairings on the night.
         */
        <section className="stage-scope bg-stage text-stage-ink">
          <Container size="wide" className="flex flex-col gap-6 pt-6 pb-16">
            {/* Dimmed and busy while a changed search is on its way; see `LiveResults`. */}
            {chosenInCountry && stage.country ? (
              <a
                href={`/explore?${withQuery(values, { fDest: null })}`}
                className="text-tint-ink inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
              >
                Back to the airports in {stage.country.name}
              </a>
            ) : null}
            <DepartureLine codes={departureCodes(values.origins)} airports={page.airports} />
            <LiveResults>
              <SearchResults
                outcome={page.outcome}
                profile={page.profile}
                filters={page.filters}
                searchValues={values}
                resultAgeMs={page.resultAgeMs}
                hubSaving={hubSaving}
                updatedAgeMs={page.updatedAgeMs}
                images={images}
                stayLinks={stayLinks}
                countries={countries}
                planTrips={planTrips}
                changeSearchHref={`/?${query}&edit=1`}
                whatToDo={(destination, city, href) => (
                  <Suspense
                    fallback={
                      <p role="status" className="text-ink-muted text-sm">
                        Loading what to do in {city}
                      </p>
                    }
                  >
                    <WhatToDo
                      destination={destination}
                      city={city}
                      {...(href ? { destinationHref: href } : {})}
                    />
                  </Suspense>
                )}
                basePath="/explore"
                flexStrip={
                  strip ? (
                    <>
                      {flexRead.flex ? (
                        <FlexDatesSection {...strip} preloaded={flexRead.flex} />
                      ) : null}
                      {flexRead.note ? (
                        <p role="status" className="text-ink-muted text-sm">
                          {flexRead.note}
                        </p>
                      ) : null}
                    </>
                  ) : null
                }
                saveSearch={
                  <SaveSearchForm
                    query={query}
                    suggestedName={suggestedSearchName(values)}
                    signedIn={page.signedIn}
                    action={saveSearchAction}
                  />
                }
                closing={
                  <TripExtras
                    offers={offersForTrip()}
                    today={new Date().toISOString().slice(0, 10)}
                  />
                }
              />
            </LiveResults>
          </Container>
        </section>
      ) : null}

      {picking && stage.country ? (
        <section aria-labelledby="airports-heading" className="stage-scope text-stage-ink bg-stage">
          <Container size="wide" className="flex flex-col gap-5 pt-2 pb-16">
            <h2 id="airports-heading" className="font-display text-display-sm">
              Airports in {stage.country.name}
            </h2>
            <p className="text-ink-muted max-w-xl text-sm">
              Choose an airport to see its trips. Each price is the cheapest whole trip we found to
              that airport.
            </p>
            {railCards.length > 0 ? (
              <ol aria-label="Airports" className="home-rail">
                {railCards
                  .map((card) =>
                    toHomeCard(card, destinationImages as Record<string, { blur: string }>),
                  )
                  .map((card, index) => (
                    <DestinationCard
                      key={card.code}
                      card={card}
                      variant="tall"
                      index={index}
                      sizes="320px"
                      headingLevel={3}
                    />
                  ))}
              </ol>
            ) : (
              <p role="status" className="text-ink-muted text-sm">
                No airport in {stage.country.name} could be priced for these dates. Try another
                country or other dates.
              </p>
            )}
          </Container>
        </section>
      ) : page.outcome ? (
        /*
         * After a search, the places the search was not about: the same card the
         * home page uses. One card that only repeats the place already searched
         * is not a section, so with nothing else to show there is none.
         */
        otherCards.length > 0 ? (
          <section
            aria-labelledby="other-places-heading"
            className="stage-scope text-stage-ink bg-stage"
          >
            <Container size="wide" className="flex flex-col gap-5 pt-2 pb-16">
              <h2 id="other-places-heading" className="font-display text-display-sm">
                Other places we can price
              </h2>
              <ol aria-label="Other destinations" className="home-rail">
                {otherCards.map((card, index) => (
                  <DestinationCard
                    key={card.code}
                    card={card}
                    variant="tall"
                    index={index}
                    sizes="320px"
                    headingLevel={3}
                  />
                ))}
              </ol>
            </Container>
          </section>
        ) : null
      ) : (
        <DestinationRail
          awaitingCountry={page.awaitingCountry}
          countryRows={countryRows}
          needsDestination={
            wasSubmitted(values) && !page.outcome && !(values.destinations ?? '').trim()
          }
          cards={railCards}
          totalCount={stage.points.length}
          mode={page.mode}
          provenance={page.provenance}
          sources={page.sources}
          assumptions={page.assumptions}
          country={stage.country}
          regionSummary={stage.regionSummary}
          clearHref={page.clearCountryHref()}
          unpriced={page.unpriced}
          pricesLoading={page.pricesLoading}
          unpricedMessage={page.notice ? stageNoticeText(page.notice) : undefined}
          controls={
            <StageControls
              mode={page.mode}
              modeHref={page.modeHref}
              action="/explore"
              carry={countryCarry}
              counts={stage.countryCounts}
              selected={stage.country}
            />
          }
        />
      )}

      {stage.country ? (
        <section
          aria-label={`What to do in ${stage.country.name}`}
          className="stage-scope text-stage-ink bg-stage"
        >
          <Container size="wide" className="pb-12">
            <WhatToDoPlaceView
              place={stage.country.name}
              places={Object.entries(resolveDestinationNames([...stage.countryDestinations])).map(
                ([code, name]) => ({ code, name }),
              )}
            />
          </Container>
        </section>
      ) : null}
    </div>
  );
}
