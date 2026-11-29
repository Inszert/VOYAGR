import type { Metadata } from 'next';
import { DiscoveryStage } from '@/components/discovery/discovery-stage';
import { toHomeCard } from '@/components/home/card-data';
import { ImageCredits } from '@/components/home/image-credits';
import { PopularNow } from '@/components/home/popular-now';
import { toPopularNowCards } from '@/components/home/popular-now-data';
import { loadStoredPopular } from '@/search/stored-popular';
import { searchFormDefaults } from '@/search/form-defaults';
import {
  AllDestinations,
  Faq,
  HowItWorks,
  NearbyStrip,
  TrustSection,
  WatchCta,
  type DestinationGroup,
} from '@/components/home/landing-sections';
import { landingPresets } from '@/discovery/landing-presets';
import { getCurrentUser } from '@/auth/current-user';
import { candidatesFor } from '@/core/hub/candidates';
import { findHubSaving } from '@/search/hub-saving';
import { getRepositories } from '@/db';
import { allAirports } from '@/providers/reference/airports';
import { WORLD_REGIONS } from '@/search/world-region-list';
import { getEnv } from '@/lib/env';
import { RecommendationsList } from '@/components/home/recommendations-list';
import { refreshRecommendations } from '@/app/actions/recommendations';
import {
  homeRecommendationRequest,
  peekHomeRecommendations,
  recommendationOrigin,
} from '@/search/recommendation-runtime';
import { resolveDestinationNames } from '@/search/destination-names';
import { Container } from '@/components/ui';
import { redirect } from 'next/navigation';
import { firstValues, loadStagePage, wasSubmitted } from '@/discovery/load-stage';
import { parseSearchForm } from '@/search/schema';
import { resolveWorldRegion } from '@/search/world-regions';
import { listPlaceableDestinations } from '@/search/destination-names';
import { resolveImagery } from '@/providers/imagery';
import { StageStatus } from '@/components/discovery/stage-status';
import { withDeadlineOr } from '@/lib/deadline';
import destinationImages from '../../../public/img/destinations/manifest.json';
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
 * The front page: the world, priced.
 *
 * The stage first - headline, compact search, globe - then the rail that says
 * in words what the globe shows, then, once a search has run, the results.
 * The search is a GET, so every state of this page is a URL: a search, a
 * ranking, a country, a destination filter. Shareable, bookmarkable, and
 * correct with the back button.
 *
 * The page computes nothing. Every figure on it was produced by `src/core/`
 * and carried here by the search or the discovery snapshot.
 */

const DESCRIPTION =
  'Search flights, a hotel and the airport transfer together, and see what the whole trip costs. Every price says where it came from and how old it is.';

export function generateMetadata(): Metadata {
  const base = getEnv().PUBLIC_BASE_URL;
  return {
    title: { absolute: 'Voyagr: see where you can go, priced as a whole trip' },
    description: DESCRIPTION,
    ...(base ? { metadataBase: new URL(base), alternates: { canonical: '/' } } : {}),
    openGraph: {
      type: 'website',
      siteName: 'Voyagr',
      title: 'See where you can go, priced as a whole trip',
      description: DESCRIPTION,
      images: [
        {
          url: '/og/landing.png',
          width: 1200,
          height: 630,
          type: 'image/png',
          alt: 'Voyagr: see where you can go, priced as a whole trip',
        },
      ],
    },
    twitter: { card: 'summary_large_image', images: ['/og/landing.png'] },
  };
}

/** Every destination by region, for the all-destinations list. Computed once per process. */
let regionGroups: DestinationGroup[] | undefined;
function destinationGroups(): DestinationGroup[] {
  regionGroups ??= WORLD_REGIONS.flatMap((region) => {
    const codes = resolveWorldRegion(region.id) ?? [];
    const names = resolveDestinationNames(codes);
    const places = codes
      .flatMap((code) => (names[code] ? [{ code, name: names[code] }] : []))
      .sort((a, b) => a.name.localeCompare(b.name));
    return places.length > 0 ? [{ label: region.label, places }] : [];
  });
  return regionGroups;
}

export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const values = firstValues(await searchParams);

  /*
   * Discover is where a trip starts; Explore is where it is searched.
   *
   * A valid submitted search - from this page's form, a lens, an old link or
   * a bookmark - carries on to the explorer with the same query, so every
   * search URL there has ever been still lands on its results. The explorer
   * has no form, so two searches stay here: one that does not parse, which
   * comes back with its errors beside the fields, and one opened with
   * `edit=1` from the explorer's "Change search", which comes back filled in.
   */
  if (
    wasSubmitted(values) &&
    values.edit !== '1' &&
    parseSearchForm(values, listPlaceableDestinations(), resolveWorldRegion).ok
  ) {
    redirect(
      `/explore?${new URLSearchParams(
        Object.entries(values).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ).toString()}`,
    );
  }

  const page = await loadStagePage(values, '/');
  const { stage } = page;

  /*
   * Photographs, if they arrive in time.
   *
   * Decoration is never allowed to hold up a price, so this is bounded by a
   * clock inside `resolveImagery` and returns whatever it has. A first render
   * on a cold cache may show gradients; the cards are designed for that, and
   * the next reader gets the pictures.
   */
  const images = (
    await withDeadlineOr(
      resolveImagery(stage.cards.map((card) => card.point.destination)),
      1500,
      'imagery',
      new Map<string, never>(),
    )
  ).value;
  const railCards = stage.cards.map((card) => ({
    ...card,
    image: images.get(card.point.destination) ?? null,
  }));

  /*
   * Below the hero: the same cards, reduced to plain values, so the mosaic,
   * the rail and the closing moment all read one object per place.
   */
  const localImages = destinationImages as Record<string, { blur: string }>;
  const homeCards = railCards.map((card) => toHomeCard(card, localImages));
  const recommended = page.recommended;

  /*
   * The lazily built list: served from storage here, so a render makes no MCP call. If the stored
   * list is older than 12 h the client asks the server action, which builds through the service.
   */
  const recoOrigin = recommendationOrigin(page.formDefaults.origins);
  // The owner's default window (August 2027), not the lens dates built from today, so the stored
  // Popular rows are the ones Explore wrote.
  const popularDefaults = { ...page.formDefaults, ...searchFormDefaults(page.today) };
  const recoView = (
    await withDeadlineOr(
      peekHomeRecommendations(
        homeRecommendationRequest(page.today, recoOrigin, page.formDefaults.currency || 'EUR'),
      ),
      1500,
      'recommendations',
      null,
    )
  ).value;

  const query = new URLSearchParams(
    Object.entries(values).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  ).toString();

  const originName = stage.originPoints[0]?.name ?? recoOrigin;
  const presets = landingPresets(page.today, recoOrigin, originName);
  const passengers = Number(page.formDefaults.passengers) || page.assumptions?.passengers || 1;

  /*
   * Popular right now: stored, real prices only. The tier is the one the globe's pin has, so the
   * two never disagree about the same place.
   */
  const tierByCode = new Map(stage.chips.map((chip) => [chip.destination, chip.tier]));
  let popular = toPopularNowCards(
    railCards.map((card, index) => ({
      card: homeCards[index]!,
      total: card.point.cheapestTotal,
      stops: card.point.fewestStops,
      excluded: card.point.excludedCategories,
      tier: tierByCode.get(card.point.destination) ?? null,
    })),
    page.provenance,
    passengers,
  );
  const compareHref = (code: string) =>
    `/explore?${new URLSearchParams({
      ...page.formDefaults,
      origins: recoOrigin,
      destinations: code,
    }).toString()}`;
  let popularCompareHref = compareHref;
  if (popular.length === 0) {
    /*
     * No discovery snapshot yet (only the worker writes one): the same stored rows the Explore
     * pages leave behind, for the default origins. No rows, and the honest empty sentence stays.
     */
    const fromStorage = (
      await withDeadlineOr(
        loadStoredPopular(
          getRepositories().kiwiOffers,
          popularDefaults,
          localImages,
          (code, origin) =>
            `/explore?${new URLSearchParams({
              ...page.formDefaults,
              origins: origin,
              destinations: code,
            }).toString()}`,
        ),
        1500,
        'stored popular',
        null,
      )
    ).value;
    if (fromStorage && fromStorage.inputs.length > 0) {
      popular = toPopularNowCards(fromStorage.inputs, 'cached', passengers);
      popularCompareHref = (code) =>
        popular.find((p) => p.card.code === code)?.card.href ?? compareHref(code);
    }
  }
  const tripLength = page.assumptions
    ? page.assumptions.minNights === page.assumptions.maxNights
      ? `${page.assumptions.minNights} nights`
      : `${page.assumptions.minNights} to ${page.assumptions.maxNights} nights`
    : 'Trip length varies';

  /*
   * Cheaper from a nearby airport: the static transfer estimates are always shown; a saving is
   * claimed only when stored prices for a nearby airport beat this one in total.
   */
  const airportPoints = allAirports().map((a) => ({
    code: a.code,
    latitude: a.position[1],
    longitude: a.position[0],
    size: a.size,
  }));
  // The listed low-cost hubs first (Bratislava, Budapest for Vienna), then the nearest, four at most.
  const nearbyCodes = candidatesFor(recoOrigin, airportPoints)
    .filter((c) => c.code !== recoOrigin)
    .sort(
      (x, y) =>
        Number(y.reason === 'listed_hub') - Number(x.reason === 'listed_hub') ||
        x.distanceKm - y.distanceKm,
    )
    .slice(0, 4);
  const nearbyNames = resolveDestinationNames([recoOrigin, ...nearbyCodes.map((c) => c.code)]);
  const nearbyOriginName = nearbyNames[recoOrigin] ?? recoOrigin;
  const nearby = nearbyCodes.map((c) => ({ ...c, name: nearbyNames[c.code] ?? c.code }));
  const top = recommended?.candidate;
  const [saving, user] = await Promise.all([
    top
      ? withDeadlineOr(
          findHubSaving({
            origin: top.origin,
            destination: top.destination,
            departureDate: top.dates.departureDate,
            returnDate: top.dates.returnDate,
            adults: top.passengers,
            currency: top.flight.price.currency,
            requestedFlightMinor: top.flight.price.amount,
            offers: getRepositories().kiwiOffers,
          }),
          1500,
          'hub saving',
          null,
        ).then((read) => read.value)
      : Promise.resolve(null),
    withDeadlineOr(getCurrentUser(), 1500, 'user', null).then((read) => read.value),
  ]);

  const base = getEnv().PUBLIC_BASE_URL;
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Voyagr',
    description: DESCRIPTION,
    ...(base
      ? {
          url: base,
          potentialAction: {
            '@type': 'SearchAction',
            target: {
              '@type': 'EntryPoint',
              urlTemplate: `${base}/explore?destinations={search_term_string}`,
            },
            'query-input': 'required name=search_term_string',
          },
        }
      : {}),
  };

  return (
    <div className="flex flex-col">
      <script
        type="application/ld+json"
        // Our own constants, serialised; `<` is escaped so no value can close the tag.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, '\\u003c'),
        }}
      />
      <DiscoveryStage
        formKey={query}
        globe={{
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
        today={page.today}
        values={values}
        defaults={page.formDefaults}
        lensDefaults={page.lensDefaults}
        errors={page.errors}
        destinationsDefault={page.destinationsDefault}
        destinationsHint={page.destinationsHint}
        carry={page.carry}
        provenance={page.provenance}
        sources={page.sources}
        season={page.season}
        airports={page.airports}
        presets={presets}
        serverOrigin={recoOrigin}
        hasSavedOrigin={Boolean(page.defaults.origins)}
        searched={false}
        action="/explore"
      />

      <PopularNow
        cards={popular}
        originName={originName}
        originCode={recoOrigin}
        tripLength={tripLength}
        compareHref={popularCompareHref}
      />

      {recoView ? (
        <Container size="wide" className="py-8">
          <RecommendationsList
            initial={recoView}
            origin={recoOrigin}
            compareQuery={page.formDefaults}
            refresh={refreshRecommendations.bind(null, recoOrigin)}
            names={{
              ...resolveDestinationNames([
                recoOrigin,
                ...recoView.items.flatMap((item) =>
                  item.returnFrom ? [item.destination, item.returnFrom] : [item.destination],
                ),
              ]),
            }}
          />
        </Container>
      ) : null}

      <NearbyStrip
        originName={nearbyOriginName}
        nearby={nearby}
        saving={saving}
        savingName={saving ? (resolveDestinationNames([saving.code])[saving.code] ?? null) : null}
      />

      <WatchCta signedIn={user !== null} />

      <HowItWorks />

      <TrustSection ageMs={page.updatedAgeMs} />

      <Container size="wide" className="flex flex-col gap-1 py-3">
        <StageStatus notice={page.unpriced ? null : page.notice} localMode={page.localMode} />
      </Container>

      <AllDestinations groups={destinationGroups()} />

      <Faq />

      <Container size="wide" className="pb-2">
        <p className="text-muted text-sm">
          Drag to turn the globe. Imagery: NASA Earth Observatory / Blue Marble.
        </p>
      </Container>

      <ImageCredits cards={homeCards} />
    </div>
  );
}
