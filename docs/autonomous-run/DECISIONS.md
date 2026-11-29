# Decisions and assumptions (autonomous run: MCP-only flights)

Each entry: the decision, why, and what would change it.

## Conflicts with earlier agreements (owner must confirm)

- **Flights only from Kiwi MCP.** Earlier the owner chose Aviasales for flights and Nuitee flights
  only once Nuitee approves production. This run makes `FLIGHT_PROVIDER=kiwi-mcp` the production
  default and turns Aviasales and Nuitee flights off by configuration (kept in the tree).
  Why: the owner's prompt says so explicitly. Change: set `FLIGHT_PROVIDER` back.
- **Kiwi terms are unverified.** The prompt itself says the terms for commercial or automated use
  have not been checked. The adapter ships behind the default, but the owner must check the terms
  before any public launch. Recorded in `docs/provider-policy.md`.
- **No live provider on visitor pages** (the earlier owner rule) is relaxed for the Kiwi MCP path
  only, as section 4 of the prompt requires: a visitor's click may trigger one MCP call when no fresh
  stored data exists (12-hour rule). The globe never calls the MCP (section 8).

## Assumptions from the prompt (named in the prompt as assumptions)

- "5 sec" means a 5-second timeout per MCP call. One constant.
- Thresholds: hub saving at least 15 EUR and 10 percent; price-drop alert at 85 percent of the
  median and at least 15 EUR less. Both configurable.
- Nearby-airport radius default 250 km.
- "The rest off" means the other flight sources. Keyless weather, FX and places stay on.
- Aggregates kept after the nightly cleanup: per route and month, median, min and sample count.

## Facts still to verify (recorded fixture, then owner check)

- The Kiwi response shape (recorded in `src/providers/mcp/fixtures/`, see the next entry).
- Whether the documented date flexibility and the hidden rate limit hold in practice.

## Slice 1: the Kiwi MCP adapter

- **One-way fixture, round-trip domain type.** The recorded answer is a one-way search
  (`inbound: null`) but `FlightOffer` requires both legs. So the 15 recorded itineraries map to
  `OneWayFare` through `searchOneWay` (month window, `departureDate..departureDateTo`), and
  `searchFlights` (return) maps only itineraries that have an inbound, counting the rest as
  `no_inbound`. The prompt did not say which; nothing is invented to fill an inbound. The return path
  is covered by a hand-made itinerary, not by a recording: a recorded return answer is still needed.
- **Price is the party's total.** The server does not document whether `price` is per adult or for
  all passengers. It is taken as the total for the `adults` asked for. Verify with a recorded 2-adult call.
- **Self transfer is `true` or unknown, never `false`.** The answer has no such field. It is `true`
  only when the next segment leaves from another airport than the last one reached (the recorded
  VIE-MXP / BGY-LIS). A `|` in the itinerary id looks like separate tickets but is undocumented, so it is not used.
- **Baggage** counts are stated: `cabinBag > 0` and `checkedBag > 0`; absent block means `null`.
- `bookingUrl` is accepted only as https on a kiwi.com host and is otherwise dropped as malformed.
- Times with a zone suffix are dropped (`unparsable_time`), not converted.
- **Budget, concurrency (2) and pacing (about 1 a second, jittered)** live in the MCP client, per
  process, in memory. Redis-backed counters and single-flight come with the cache slice. A retry counts as a call.
- **Env.** `FLIGHT_PROVIDER` default is now `kiwi-mcp`; `ALLOW_LEGACY_FLIGHT_PROVIDERS` (default
  false) is the production switch for `aviasales`, `liteapi`, `live`. `mock` is still governed by
  `ALLOW_MOCK_IN_PRODUCTION`. `.env.example` was appended with placeholders only (could not read it
  first in this run, so check it for a duplicate `FLIGHT_PROVIDER` line).
- `docs/provider-policy.md`, `README.md` and `data-source.ts` are not updated yet (not in this slice).

## Slice 2: the 12-hour read path

- **Flight freshness is 12 h** (`FLIGHT_MAX_AGE_MS`). Changed test: `flex-dates.test.ts` "30 minutes is the edge" now tests the 12-hour edge (it reads `DEFAULT_FRESHNESS.flights`). `freshness.test.ts` keeps its own 30-minute limits for the generic function; a 12-hour policy block and the label were added. Label: whole hours rounded down, "checked less than 1 h ago" under an hour.
- **The observation time travels inside the cached value** (`{offers, observedAt, v}`), because `CacheStore.set` stamps the write time; warming Redis from a 10-hour-old Postgres row must not make it look new. Cache TTL is the remaining fresh time, so a cache entry is never stale; stale data lives only in Postgres (`kiwi_offers`, never expired by the database).
- **Postgres table is new (`kiwi_offers`), not the LiteAPI snapshot**, whose rows vanish at `expires_at`; the stale fallback needs old rows to survive. Key: origin, destination, dates, adults, currency. No cabin (the Kiwi call has none).
- **A process that loses the Redis lock waits (6 s, polling the cache) and never calls the MCP itself**; on timeout it serves stored data or `no_data`. Redis down means the lock is treated as held (proceed alone). Nothing wires the lock to a real Redis client yet.
- **An empty successful answer is stored** (it is a fact: no flights), and counts as fresh.
- Not done: nightly cleanup, the daily budget in Redis, wiring the read path into pages or the provider factory.

## Slice 4: hub and nearby-airport comparison (all figures are ESTIMATES or thresholds)

- **Candidates are data** in `src/core/hub/candidates.ts` (`ORIGIN_TABLE`): BUD, VIE, KSC, FRA, IST, PRG, WAW, MUC, MXP, BCN, each with listed low-cost hubs. Positions come from the repo's OurAirports data; distance is the great circle from `src/core/distance.ts` (whole km). Nearby = `large` airports within 250 km (configurable `maxGroundKm`) plus the listed hubs.
- **Ground transfer ESTIMATE (EUR, one way, by straight-line km):** up to 60 km 15.00 EUR / 60 min; up to 120 km 25.00 / 105 min; up to 180 km 35.00 / 150 min; up to 250 km 45.00 / 200 min; up to 400 km 65.00 / 290 min. Beyond 400 km no estimate, so the candidate is left out. Labelled `basis: 'estimate'`. Not quotes.
- **Materiality thresholds:** saving at least 1500 minor units AND at least 10 percent of the requested total (both configurable). The percent test is cross-multiplied in integers, exact at the boundary. A candidate with no price is never compared.
- **Self-transfer:** more than one separate ticket returns the key `hub.selfTransfer.separateTickets`; copy is the UI's job.
- fast-check is not installed: properties use a seeded LCG loop (500 cases).
- Comparison assumes one currency; converting is the caller's job (`src/core/fx.ts`).

## Slice 3: nightly cleanup and the route graph

- **What is aggregated.** Per route (origin, destination), month of departure (YYYY-MM) and currency: the median and minimum of the cheapest offer price of each stored lookup (one sample per `kiwi_offers` row, rows with no readable price are skipped), and the sample count. Integer minor units only; an even-count median is the floor of the mean of the two middle values. Computed from the rows about to be deleted, written before the delete.
- **What is deleted.** `kiwi_offers` rows with departure date before today (UTC day, passed in the job payload; the pure code never reads a clock). Today's departures are kept. `route_graph` has no dates of travel and is never pruned.
- **Observation rows.** `price_observations` is keyed by watch and carries no departure date, and has its own retention (`pruneOlderThan`, keeps each watch's cheapest). The cleanup does not touch it; the only departure-dated table today is `kiwi_offers`. Calendar days and watch snapshots are not stored separately yet.
- **Merging across nights.** A month is cleaned over many nights, so a write into an existing bucket merges: min and count exact, median becomes the count-weighted mean of old and new medians (a true median cannot be rebuilt from two medians). An approximation, documented in the repository interface.
- **Schedule.** The worker checks every minute and enqueues `cleanup.nightly` once per UTC day from `CLEANUP_UTC_HOUR` (default 3, 0 to 23). A restart later the same day enqueues once more; harmless since the delete is idempotent, though the merge could double-count only if a run failed between writing aggregates and deleting. Aggregates are written first on purpose: losing a baseline is worse than counting one twice. The job never calls the MCP.

## Slice 5: price-drop detection

- **Observations are recorded only when a lookup actually happened** (a user request or the lazy recommendation generation). There is no background polling, so alert quality depends on usage: a route nobody looks up gets no baseline and no alert. An optional, rate-limited "refresh my watches on app open" step (12 h rule applies) is suggested and not built.
- **Baseline** (`src/core/alerts/baseline.ts`): median of cheapest-price observations of one route, month and currency in the last 30 days; fewer than 5 means `null` (no guess). Even count: floor of the mean of the middle two. Future-dated observations are ignored. The observation being judged is excluded from its own baseline.
- **Material drop** (`detect.ts`, constants in `constants.ts`): new price at most 85 percent of the median (cross-multiplied, exact) AND at least 1500 minor units below it. Results carry a reason code: no_baseline, invalid_price, currency_mismatch, not_material, duplicate_observation, duplicate_window.
- **De-duplication:** same watch and route not twice within 24 h (exactly 24 h is allowed again); never twice for the same observation id, also enforced by `UNIQUE (watch_id, observation_id)` in the new table.
- **Persistence:** additive migration `0018_price_alerts.sql` (`price_alerts`), memory and Postgres repositories, contract test (Postgres cases skip without a database; not run against a real one). The alert text is a normal `notifications` row.
- **Delivery** (`src/notifications/price-drop.ts`): in-app notification always, web push through the existing `deliverNotification` when the channel is configured, and email through the injected `EmailProvider` (console driver in dev and tests). Honours `priceDropAlerts` preference. The email carries a `List-Unsubscribe` header to `/account`; the layout's note that Voyagr sends no alert mail is now out of date. Nothing calls this yet from a lookup path (not wired).

## Slice 8a: the read path is the flight provider

- `FLIGHT_PROVIDER=kiwi-mcp` now builds `KiwiCachedFlightProvider` (`src/providers/flights/kiwi-cached.ts`): a `FlightProvider` that runs each origin x destination pair through `KiwiReadPath`. Same `metadata.id` (`kiwi-mcp`), so provenance and orchestrator code are unchanged. Cache and Postgres are resolved on first search, so building the registry opens no connection.
- **Stale is labelled on the offer**: it keeps its original `observedAt` (the freshness engine judges that) and its `source.displayName` becomes "Kiwi.com, checked 14 h ago". All pairs with no stored data and a failed call returns the error, not an empty page.
- **No `searchOneWay` / month sources on this provider**: they would be MCP calls outside the cache and the 12 h rule. The orchestrator already treats their absence as "not offered", so one-way pairing is off under kiwi-mcp. Revisit if wanted, through the read path.
- `directOnly` is applied after the lookup (the cached key has no such flag); results are sorted cheapest first and cut to `maxResults`.
- Registry also refuses `aviasales`, `liteapi`, `live` in production unless `ALLOW_LEGACY_FLIGHT_PROVIDERS=true` (same rule as `parseEnv`, for an Env that bypassed it). Outside production they stay selectable, as before.
- Changed test setup: the "production serves no fixtures" fixture used `aviasales`; it now uses `kiwi-mcp`, the only production-valid value.
- Existing failure, not from this slice: `orchestrator.test.ts` "calls the same quote stale once it has aged past the limit" expects a 30-minute limit; flights are 12 h since slice 2.

## Slice 7: lazy recommendations

- **One MCP call per generation**: `search-flight` with `flyTo: "anywhere"` and `one_for_city: true` plus the date window and a nights range. The brief's "anywhere plus one_for_city" is read as one combined call, not two; it keeps a generation at 1 call.
- **Budget**: this feature has its own daily allowance (`RECOMMENDATION_DAILY_CALLS`, 20 per UTC day, in memory per process) checked before the call, on top of the MCP client's global budget. A spent allowance keeps the stored list and reports `refreshFailed: 'budget'`. A failed call, an unusable answer or an answer with no usable destination also keeps the stored list (`'error'`) and the age label; an empty answer never overwrites a good list.
- **Freshness**: the stored list's `generatedAt` is the instant the MCP answered; fresh means 12 h or less (`FLIGHT_MAX_AGE_MS`). `peek` reads storage only and never calls the MCP. Simultaneous requests for one key share one generation.
- **Deterministic build** (`src/core/recommendations/build.ts`): cheapest return per destination in the requested currency, cheapest first, 12 lines; prices are the offers' own integer minor units. No score is invented: ranking is by price only. The candidates are the offers of that generation, which are also written to `kiwi_offers` (cheapest per destination) and, for nonstop routes, to `route_graph`. The list is not filtered by the graph, since that would hide every new destination forever.
- **Storage**: migration 0019 `recommendation_lists`, keyed by origin, date window, adults, currency; memory and Postgres repositories. The Postgres one was not run against a real database.
- **UI**: `RecommendationsList` shows the stored list at once, runs the injected `refresh` once when the list is not fresh, and keeps a fixed minimum height of five rows with skeleton rows for unknown ones. Not done: the server action or route that builds the service and the page that mounts it, a per-origin warm-up, and a contract test for the Postgres repository.
- `src/search/orchestrator.test.ts` "calls the same quote stale once it has aged past the limit" fails in the working tree and is not caused by this slice (it expects the old 30-minute limit).

## Slice 6: lazy globe

- **What the globe shows.** Arcs from the home airport to destinations present in `route_graph` (a route exists because an earlier lookup stored it), drawn through the existing `routes` GeoJSON so `globe-arcs.ts`, camera, data model and rendering are untouched. An airport with no stored edge or no known position is not drawn. Merged in `stage-host.tsx` by `withStoredRoutes`: routes the page already draws win; at most 25 stored lines are added, unranked (`stops: null`).
- **Why stored only while moving.** `loadStoredRoutes` takes a `RouteGraphRepository` and nothing else, and `/api/globe-routes` imports no provider; the zero-call test mocks the provider registry and MCP client modules and fails on any call. The browser loader can only reach `/api/globe-routes`, debounced (350 ms) with the previous request cancelled.
- **Click is the only paid path.** `RouteOffersPanel` calls `/api/route-offers` (one `KiwiReadPath.lookup`, single-flight per process). Prices are formatted server-side from `Money`. Unmounting aborts the request; `no_data` shows "nothing is saved for this route yet".
- **Limits.** Only edges exist in the route graph, so stored routes carry carriers and last-seen but no price; prices appear after a click. The globe does not report its viewport, so stage-host asks for the whole world; the endpoint already accepts a box. Mounting the panel from a globe click and its dates (from the search) is not wired.
- **Test changed on purpose.** "calls the same quote stale once it has aged past the limit" in `orchestrator.test.ts` now uses `FLIGHT_MAX_AGE_MS` from `src/core/freshness.ts` (12 h, the flight policy since slice 2) instead of the old 8-hour probe against a 30-minute expectation; it still asserts a quote just inside the limit is fresh and one just past it is stale.
- **Slice 9: click-to-panel.** The arc SVG stays `pointer-events: none`; only each arc's 5px glow stroke takes the pointer (`globe-stage.tsx`), and an arc faded to under 0.3 opacity is not a target. `ArcRun` gained optional `origin`/`destination`. `GlobeStage` takes `onRouteSelect`; `stage-host.tsx` keeps the open route in state and mounts `RouteOffersPanel` in a dialog with the dates from `departureDate`/`returnDate` in the address at click time (no dates: it says to choose dates and makes no call). Camera, data and rendering model untouched. Build note: `.env` sets a legacy FLIGHT_PROVIDER, so the production build needs `FLIGHT_PROVIDER=kiwi-mcp` in the environment.

## Slice 5b: price-drop wired to the lookup path

- **Hook point.** `KiwiReadPath.fetch` (src/providers/flights/kiwi-read-path.ts) calls `onFreshObservation` once, after a successful MCP answer is written to both stores. Cache hits, row hits, stale fallbacks and lock losers never reach it, so an observation exists only when a lookup really happened. Its failure is logged and never changes the lookup answer. No timer anywhere.
- **Observer** (`src/watches/price-drop-observer.ts`): cheapest positive offer in the lookup currency, per route and departure month, into a `RouteObservationStore`; then every active watch whose saved search has that origin and destination gets `raisePriceDropAlert` (delivery: in-app, push channel when configured, email through the registry provider, console driver in dev). Registered in the provider registry for `kiwi-mcp`.
- **Watches** come from `src/watches` records via a new `TravelWatchRepository.listActive()` (memory and Postgres; Postgres not run against a real database).
- **Known limit.** The observation store is in process memory: a restart loses the baseline until five lookups accumulate again, and a multi-instance deployment keeps one baseline per instance. A durable table is a later slice. A watch matches a route by origin and destination only, not by its date window.

## Slice 10: hub saving and recommendations on pages

- **Hub line is storage-only.** `findHubSaving` reads `kiwi_offers` rows (same key the read path writes) for each candidate airport of the top result's route and dates; a row older than 12 h or with no price is "not priced", never guessed, and no priced candidate means no line. It issues no MCP call, so a candidate shows a price only if an earlier lookup stored it. Only the top-ranked trip's route is compared.
- **EUR only.** The transfer estimate is EUR and there is no fx rate to convert it, so a search in another currency gets no line (a missing rate fails, per the fx rule).
- **Home list**: the page renders `peek` (storage only); the client calls the `refreshRecommendations` server action, which runs `ensure`. The MCP client is created lazily on the first call (`lazyMcpClient`), so a render never constructs one. Origin is the first of the form defaults (VIE), window today+14 for 30 days, 3 to 7 nights, 1 adult.
- A source-scan test asserts no `page.tsx`, `load-stage.ts` or `hub-saving.ts` imports the MCP client or Kiwi provider.

## E2E triage after the first full run (29 failures)

The first `npm run test:e2e` run on this branch (8 workers) failed 29 tests. Re-run at `--workers=2` against a production build with the suite's own environment, each was one of:

**(a) A real bug in this branch.** The desktop filter rail started its `--rail-gap` at 0 and replaced it with a measured value after hydration, so the server-rendered results column was about 70px narrower than the hydrated one and everything reflowed by up to 600px a moment after first paint (a layout shift, and the cause of clicks on a result's "How the score adds up" and "Full cost breakdown" landing on the wrong element under load). Fixed in `src/components/search/live-search.tsx`: the variable now starts at what the wide container's geometry gives and is then replaced by the measurement. Covers "explains why the top result ranks where it does", "shows every cost line with its confidence", "explains a trip in words", and "narrows to one set of dates" on desktop.

**(b) Tests out of date with a deliberate change, updated to the current behaviour (assertions keep their meaning):**

- `search.spec.ts` "picking a lens...", "works with the keyboard...", `accounts.spec.ts` "a saved preference becomes a search default...": "Travel style" and "Optimise for" in More options are radio groups now (`more-options-panel.tsx`), not dropdowns. The tests read the checked radio of the named group.
- `search.spec.ts` "submits the form and returns ranked trips", `shared-globe.spec.ts` "is the same map and canvas...": the front page's "To" opens on "anywhere", and an anywhere search is a country, then airport, then trips path (explore page), so it does not list "N trips match". The tests now name the places first (`chooseAPlace` in `support/searches.ts`).
- `search.spec.ts` "offers alternative flights/hotels ... swaps one in": the first checked radio on the page is now one of More options' ("Any number of stops"), so the check is scoped to the leg's own region. They also wait for the leg changer to hydrate before pressing it (a press before React takes over is lost).
- `search.spec.ts` "offers the flexibility presets without opening anything": the presets moved inside the date calendar (radio group "How flexible are the dates"). The test opens the calendar.
- `things-to-do.spec.ts` "has no accessibility violations ... reaches no third party": the street map's tiles come from OpenStreetMap, the one third-party host a map may talk to (`src/components/map/osm.tsx`, `src/consent/csp.ts`). The test answers that host with a stub (no real network) and asserts no other external host.
- `explore.spec.ts` "puts the pointer on the planet": on a phone the explore form is stacked over the full-page canvas, so the canvas centre is the form's. The test hit-tests the centre of the page's stage slot, which is where the planet is at every width.
- `stays-start.spec.ts` "the destination field is the first control after the tabs": on a phone the stays form folds behind "Change search" once the page hydrates (`stay-search-form.tsx`). The test opens it first, as `stays.spec.ts` does.
- `trips.spec.ts` "keeps a plan, splits what a group spent...": waits for a non-empty document title before running axe. A tab is a client navigation and axe, run in the gap, sometimes read no title. Observed on this branch only (about one run in four at 2 workers); main passed 6 of 6, so a leftover cause on this branch is not excluded. The title is still required.

**(c) Failing on main too.** None found. Every test that failed here passed when re-run alone at low concurrency; the contention-only failures (`accounts.spec.ts` "signs out and back in" and "refuses a duplicate email", the cost-line and swap tests in the 8-worker run) passed at `--workers=2`. The suite needs `--workers=4` or fewer (see the e2e contention note).

### Pre-existing e2e failures on main

None identified. Only `trips.spec.ts` "keeps a plan, splits what a group spent exactly, and knows the emergency numbers" was checked on a main build (webpack build, because the junctioned `node_modules` breaks Turbopack's root): 6 of 6 passed.

## 2026-11-29 Job 2 search side

- All airports in suggestions (not large-only): medium airports like KSC and TAT are the ones people fly from. Cost: bigger page prop; if too heavy, trim `detail` or load lazily later.
- One pure ranker (`searchAirports`) replaces the component's own matcher, so tests cover what the field does.
- Local names (Wien, Munchen, Roma, Kassa) via a short explicit alias table by IATA, because NFD folding cannot turn Wien into Vienna.
- Multi-airport cities are an explicit table, not derived from the dataset's city field, which is the municipality ("Pendik, Istanbul") and groups wrongly. Berlin lists BER only; Budapest is single and absent.
- Nearby airports: nearest by great circle, straight-line km, never described as a drive or a price.

## 2026-11-29 Job 1 rate limits (budgets, backoff, single-flight)

- Budgets live in `src/lib/window-budget.ts` (`WindowBudget`): fixed window, atomic INCR, EXPIRE set when the key is created (window remainder + 60 s). Redis through the existing `connectIoRedis` client (`src/cache/budget-store.ts`, one memoised connection, opened on first spend); no new client or dependency. Without `REDIS_URL`, or when Redis errors, the old per-process counter is used (one warn per window) so a Redis outage never refuses a call.
- Key names, by limiter and window, never by secret: `voyagr:budget:mcp.web:<YYYY-MM-DD UTC>`, `voyagr:budget:mcp.refresh:<YYYY-MM-DD UTC>`, `voyagr:budget:day-prices:60000ms-<minute index>`. Windows: UTC day for MCP, 60 s for day-prices. Limits unchanged (200, 60, 120).
- A refused call still INCRs in Redis (used is reported capped at the limit); not decremented, keeping the operation to one round trip.
- Refusal log: once per window per limiter at warn, fields `limiter`, `used`, `budgetLeft`, `resetInSeconds`. The old "kiwi background refresh stopped" line is replaced by this one (`budget mcp.refresh refused a call ...`).
- 429 / rate-limit text (`/rate.?limit|too many requests/` in an answer under 500 chars): wait 1 s * 2^n with up to 25% jitter, cap 30 s, at most 2 retries (separate counter from the 5xx/timeout retries, which keep their 400 ms base). Retry-After is read from `error.headers`, `error.retryAfter` or "Retry-After: N" in the message, capped at 30 s. The MCP SDK's `StreamableHTTPError` carries no headers, so against the real server the exponential path is what runs; the header path is covered by the fake only. The "Something went wrong" single retry in `kiwi-mcp.ts` is untouched.
- `AppError.retryAfterSeconds` (new, default null): set on a spent budget (seconds to window reset) and on an exhausted 429 (Retry-After, else 30). It is not serialised to clients.
- Single-flight is in `KiwiMcpClient.callTool`, keyed on purpose, tool and key-sorted arguments, so it holds for every caller; `KiwiReadPath` already shared one lookup per key and keeps doing so.
- `DayPriceDeps.admit` may now return a promise.
- `DISCOVERY_REFRESH_ENABLED` is already `booleanish.default(false)`; not edited.

## 2026-11-29 Explore page budgets and the month calendar

- Budgets: stage 4 s (unchanged); every extra (imagery, stay links, signed-in trips, hub saving, month strip) 1.5 s each, run in parallel, so the page is at most 5.5 s when cold and about 1.5 s warm. Parallel rather than sequential so the extras cost the page their maximum, not their sum.
- The page never starts a Kiwi call for the month strip: `DayPriceDeps.storedOnly` reads the cache and throws inside the read-through loader instead of calling the provider. A stale entry is served as it is.
- Gap, not invented: there is no queue job that refreshes day-prices (the `cache.refresh` job covers discovery snapshots only). A month missing from storage is therefore filled only when somebody opens the calendar API (`/api/price-calendar`) or the destination page. The page says "Some month prices are not available yet. Try again in a moment." (one line, `role=status`) rather than "being checked", because nothing is checking in the background. A `calendar.refresh` job is the follow-up if the strip should fill itself.
- A deadline or a failed read of the strip shows the same single line; the strip itself is hidden when no day is priced (existing behaviour).

## 2026-11-29 Best options: multi-place search shape and ranking rules

- Search shape: one call per origin, `flyFrom` a single origin, `flyTo` the comma list, `one_for_city: true`, date range plus nights range. Measured 1.5 to 2 s and one offer per destination city. Comma lists in `flyFrom` work (6 s, 15 offers) but return only the cheapest 15 overall and mix airports between the outbound and the return, so they cannot give one row per pair. Cost: N calls for N origins, which stays under the existing per-provider limiter and call ceiling.
- A pair is its cheapest whole trip: total, then per person, then stops, then departure date, return date, provider id. Per person is the total divided by travellers, rounded half up to a whole minor unit. One currency per pair (alphabetically first, deterministic).
- Sort modes: price; value (total per night, compared by cross-multiplication, no division); fewest stops; shortest trip. Every mode ends in the same tie-break chain, so the output is the same for any input order.
- Unpriced pairs always follow all priced rows, ordered by origin then destination, with the text "no price yet, check once".
- Tier, from the spread of the priced rows in the same currency: lowest total (ties included) is Cheapest; within 10 percent of the lowest, or in the lowest 40 percent of the lowest-to-highest spread, is Good value; anything else is Expensive. A currency with a single row is Cheapest. The chip always carries the word; the colour is a second signal. These cut-offs are a guess until looked at on real data.
- Wording never claims a transfer: "flights only" unless `transferIncluded` is true, then "including the airport transfer".
- Age text is the existing `checkedAgoLabel`, which says "checked less than 1 h ago" under an hour; it does not give minutes.

## Job 3 A: several places in From and To (2026-11-29)

- Limits: 5 origins, 10 destinations, in `src/search/place-list.ts`. Origins are always held to 5 in `parseSearchForm`. Destinations are held to 10 only when the caller passes `{ limitDestinations: true }` (`load-stage.ts` does, for what a visitor typed). The discovery snapshot and saved watches hand over whole catalogues (an expanded "anywhere") and must not break. Consequence: an old watch link with more than 10 destinations opens /explore with the limit message on To.
- URL shape: `origins=KSC,BUD,VIE`, `destinations=AYT,MLA,SPU`, no spaces. Old values (`VIE`, `VIE, BTS`, `vie bts`) parse the same. A repeated code is kept once. A word that is not an airport is a field error naming the word, never dropped.
- A city (London) or a country (Hungary) is picked as one suggestion and becomes one chip per airport, so each can be removed alone and the URL stays plain codes. If only some fit under the limit, those are added and the message says "Added 3 of 12 airports." Country picks list priceable airports first, at most 12.
- Anywhere and a region are chips that stand alone: choosing one clears the codes, choosing a code clears it. "Everywhere and also VIE" has no answer.
- The field submits through one visually hidden text input named `origins` or `destinations` (required when the field is), so Swap, the Anywhere and Regions buttons, the live search's validity reading and its "Add a destination" reason keep working unchanged. The visible combobox has no name. A `type=hidden` input was rejected: it takes no part in validity.
- The chips field is opt-in (`multiPlace` on `SearchFieldGroup`), used by the Explore form only. Discover's panel (`compact-search`) keeps `AirportInput` until its owner switches it.
- Blank To: the schema message is now "Choose where to go: an airport, a city, a country, or Anywhere." The Explore form also shows it beside To when From and both dates are set and To is empty, tied by `aria-describedby`. Empty To is required in the Explore form; before, it ran no search silently.
- Enter: with a suggestion open it picks; a whole known code typed picks; otherwise Enter submits when valid. An empty required field is refused by the browser's `invalid` event and the message appears beside the field with focus on its box.
- Dates: the existing `DateRangeField` already uses `<input type="date">` with real labels (native picker on a phone) plus the calendar button. No change.
- Remove buttons are 44 px square (`size-11`) inside a 32 px chip, overlapping its vertical padding by 6 px each side.

## Job 3 C: best options on Explore (2026-11-29)

- The best-options call is not the adapter's `searchFlights`: kiwi-mcp.ts cannot send `one_for_city` or a date range and is not ours to edit now. A small provider inside `best-options-loader.ts` sends the call and reuses the adapter's exported parser; the read path is unchanged. Storage key: origin, the window dates, and `AYT,MLA,SPU@4-14` (sorted codes and nights) in the destination column (TEXT).
- Cap and budget: 6 live calls per page view, counted before the call; a refused lookup falls back to storage or `no_data`, so the pair stays in the list as unpriced. After 1.5 s the page uses storage only for places still answering; their call keeps running and lands in storage.
- A pair is read from the offer's own first and last airports, and only pairs that were asked for are kept.
- Choosing a row sets `fOrigin` and `fDest`. `fOrigin` is a new filter (same kind as `fDest`), cleared when From or To changes.
- Watch-link regression: Job 3 A set `limitDestinations` for every stage page, so a saved watch with more than 10 destinations opened with the limit message. The limit now requires the form's `placeLimits=1` field; the chips field already caps at 10 in the browser. Test changed: `explore-search-form.test.tsx` "same parameters as Discover" now allows that one extra field, because only the explorer form sends it.
- The block shows only for more than one pair; a single pair is the existing results.

## Job 4: Explore redesign (2026-11-29)

- Tests changed: none weakened. `best-options-list.test.tsx` kept all 6 assertions (the "what the price includes" block is a role=group of spans, not a list, so listitem counts stay true) and gained 2 (includes in words, one link per priced card). New `chip-tier.test.ts` (2). Suites: src/components, src/discovery, src/app/(stage): 96 files, 852 passed.
- The globe's tier is computed in `src/discovery/chip-tier.ts` with the same integer rule as `tiersFor` in core (not exported, core not editable here). Tier labels use the same words.
- Focus ring colour moved from brand-500 (4.16:1) to `--color-focus` (11.8:1), site-wide.
- Co-author trailer on these commits is Claude Sonnet 5.5 (the session's attribution), not Haiku 5.5 as the brief asked.

## Job 5 landing (2026-11-29)

- consent-banner.test.tsx: the cookie text assertion changed to the new, shorter wording. Reason: the bar became a compact bottom-left card (Details, Decline, Accept in one row); the claim it makes is unchanged. The equal-weight and link assertions are untouched.
- Landing removes HeroRail, the four promises, DestinationMoment, NextTripPanel and the "See prices for ..." wall from `/`. Their content moved to Popular right now, How Voyagr works and All destinations. The components stay in the repo.
- Footer has no Contact link: the repo holds no contact address and one was not invented. About points to #how-it-works.
- Pin provenance (`src/discovery/pin-provenance.ts`): a pin follows its flights source, not the page's weakest-wins value.
- Stepper arrows are now minus and plus side by side, 44px each, instead of two stacked 16px chevrons.

## 2026-11-29 Landing polish (Job 5 follow-up)

- Phone fold: shorter promise on a phone (`PROMISE_SHORT`, the full sentence from `sm`), headline 30px, no top padding in the hero column, and Leaving/Back side by side in a bare date range (shared `DateRangeField`, so Explore's phone form is a row shorter too). Search button bottom edge at 390x844: 799 px before, 670 px after.
- Cookie card: bottom-right from `xl` (1280), over the globe, because the form, button and quick starts are on the left; on a phone it is about 130 px tall (13px text) and the Search button ends 29 px above it. Equal-weight Decline and Accept unchanged. (Superseded, see below.)
- Focus: the search's borderless inputs (From/To chips input, travellers, dates) had no ring. Restored with an unlayered `.voyagr-search input:focus-visible` rule in globals.css (unlayered, so it beats `focus:outline-none`).
- Open Graph: PNG, not SVG, because Facebook, LinkedIn, Slack and X do not render an SVG og:image. `scripts/generate-og.mjs` draws an SVG from the tokens and rasterises it with Playwright (already a dev dependency); output `public/og/landing.png`, 1200x630, no price on it.
- Tests: none changed; all existing assertions still hold.

## Cookie card below 1280 px: in the flow, after the footer

- Chose the smallest change that is true at scroll 0: below `xl` the card is no longer `fixed`; it sits in the document flow after the footer (`xl:fixed xl:right-4 xl:bottom-4` unchanged above 1280). Reserving bottom space in the hero cannot work, because the hero is taller than the screen on a phone and a fixed card covers whatever is at the bottom of the first screen. A bottom sheet has the same problem.
- Cost: on a first visit below 1280 the card is below the fold, not on the first screen. Nothing runs before Accept (Travelpayouts loads only after it), so an unseen card never switches tracking on. The footer's "Cookie settings" still reopens it.
- Decline and Accept unchanged (equal weight, 44 px, normal tab order, no focus trap). `--consent-h` is now published only while the card is fixed, so no empty band is left under an in-flow card.

## E2E triage of the 49 failures in e2e-final-clean.log (2026-11-29)

Reproduced against a production build of this head (NEXT_DIST_DIR=.next-e2e, the suite's own mock environment, port 3200), 2 workers. For the eight affected spec files, 219 of 220 pass; the one left is below.

- **The front page is not the explorer.** Job 5 made `/` a hero with a chips search and three quick starts. The rank links, the rail ("N destinations, ranked by ..."), the country picker and "Nothing priced in X yet" are the explorer's. Specs that opened `/` for those now open `/explore`. Each assertion is kept; only where it is made changed. The h1 "See where you can go" stays asserted on `/`.
- **No "Show every search option" toggle.** The old compact search folded its fields; the landing search shows them at every width and folds only "More options". `openSearch` no longer presses a toggle: it waits for the entrance motion and for From to be visible. `closeSearch` is gone (nothing to close); the phone check it served is covered by the globe buttons being reachable.
- **Lenses became quick starts.** The "Kind of trip" links no longer exist (CompactSearch is unused). The three quick starts (`Quick starts` nav) are the equivalent: the lens tests now click a quick start, check the form was filled (travel style, Optimise for) and, for "Cheapest week", press Search and check the explorer's address keeps `optimisationMode=cheapest`. A quick start fills the form and searches nothing until Search is pressed (landing-presets.ts says so), so the test no longer expects "N trips match" straight after the click.
- **Places are chips.** From and To are lists of chips with a box beside them, so `toHaveValue('VIE')` on the combobox became a check of the chips (`chosenPlaces`), and `chooseAPlace` removes the Anywhere chip and picks each code with Enter. "keeps a rejected form usable" now covers the two things that can still happen: an empty From (message beside the field, nothing else lost) and an address carrying "VIENNA" (server message, the word kept as a chip). The old test typed VIENNA and pressed Search; the chips input drops uncommitted text on submit by design (Job 3 A), so that path cannot reach the server any more.
- **Rail cards carry the price beside the link, not in its name.** `Search trips to Split` is the link, `from EUR 212.94` is in the same list item. Assertions follow that. The price chips on the globe are still counted, but only the priced ones: the globe also draws name-only labels that appear as the map loads, which made the count a race.
- **Back to the front page** may carry `?edit=1&origins=...` because the page reopens itself at the remembered or guessed origin (a replace, not a new entry). The test asserts the pathname.
- **Stays.** The front page no longer shows the Hotels / Flights + Hotels choice; the test now checks the Stays link in the primary navigation and that it leads to a page with the choice. OPEN PRODUCT QUESTION for the owner: if the choice should be on the front page too, that is a design decision, not a test fix.
- **Browser time zone fixed to Europe/Vienna** in playwright.config.ts. The front page guesses From from the zone; the suite passed or failed by the developer's own zone (a Bratislava machine got BTS and a mismatch with every `origins=VIE` assertion).
- **Real bugs fixed in the product** (each with a test that fails without it): live-search `checkValidity()` fired the place fields' invalid handler on arrival, showing an error and taking focus on a form nobody had touched; typing a three-letter code that is an airport listed a country first (VIE chose Vietnam); a country picked on Explore no longer started To at its airports; a signed-in visitor's saved home airport was replaced by the time-zone guess; the globe's Globe/Map switch and zoom buttons were under the form on the front page and on a phone's Explore.
- **Globe buttons.** Not a camera or rendering change: the buttons are the same elements, drawn in the hero (React portal) on the front page, where the planet's box is a window behind the search (on a phone a fixed 118vw square at 38% of the screen). Below 1024px they sit in a strip the hero keeps free (`pb-20` on its container); from 1024px they hang under the header at the right. On Explore a phone's buttons moved from the middle of the box (where the form is) to the bottom, beside the planet. The test scrolls the switch into view first: the hero is taller than a phone's screen, so reachable includes a scroll. Not changed: on a phone's Explore the price key sits partly over the Globe switch (pre-existing).
- **Not fixed, and why.** `search.spec.ts` "narrows to a destination without running another search", mobile-chrome only: on a 412px screen every priced chip of a 3-place search is hidden by the globe's label layout (a chip is about 262px wide and the pins fall where it fits on neither side). That is the globe's label layout and the Job 4 chip width, which CLAUDE.md puts off limits; fixing it means shortening the chip on narrow screens (drop "demo data" and the tier word, keep name and price). The test's assertion is right and is left failing.
- Co-author trailer on these commits is Claude Haiku 5.5 as the brief asked.

## Reviewer fixes (2026-11-29)

- Unknown codes are checked in `parseSearchForm` (injected `isAirport`, so the schema still owns no catalogue) and again in `loadBestOptions` as a guard: a code the catalogue lacks never costs a live call.
- **Globe chips at 412 px, not fixed.** The label layer already ranks priced pins above names. The hiding is geometry: a priced chip is 262 to 266 px wide, the label region on a 412 px screen is 356 px, so a pin whose dot lies between about x=127 and x=285 fits on neither side and is hidden (measured: SPU, AYT, CHQ all `voyagr-chip-collided`, while the 57 px name Delhi shows). The test passed 1 run in 3 as the planet spins. Fixing it means a shorter chip on narrow screens (chip content, Job 4) or drawing a chip away from its own pin, which misplaces the price. Both are outside "label priority", so no code was changed. Decision for the owner: shorten the chip on phones (name and price only)?
- **OWNER QUESTION, per person or total?** Our two real Kiwi calls for VIE to LIS, 15/12 to 20/12, gave cheapest 171 EUR for one adult and 367 EUR for two adults. 367 is more than twice 171, so the figure fits a total for all passengers, not a price per person. Please confirm one quote on Kiwi's own site (same route, dates, one then two adults) before we label any price "per person".

## Phone globe chip: price only below 640 px (2026-11-29, owner decision)

- Chips 262 to 266 px wide cannot fit in the 356 px label area of a 412 px phone, so a pin whose dot is mid-screen fits on neither side and the layout hid it. Below 640 px a priced chip shows only its price (for example "€430"); the destination name (and the tier and source words) show while the chip is focused, which a tap does. At 640 px and wider nothing changes.
- Done in CSS only (`.voyagr-chip-extra` inside `.voyagr-chip[data-priced]`, a max-width 639.98px media query), so there is no SSR hazard and the camera, data and render loop are untouched. The hidden text is visually hidden, not removed, so the link's accessible name keeps the full name and price. The chip stays a link with the existing 44 px hit area (`::after`).
- Priced chips are never hidden in favour of names: `labelPriority` ranks priced before unpriced at every width, and a unit test now pins that a name that would take a priced chip's room yields.
- E2E "narrows to a destination": unchanged. It clicks the first visible priced chip by its href, and a tap focuses (revealing the name) and follows the link in one gesture, so the test never looked for the name as text. Nothing asserted was weakened.

## Front page: the choice is back (2026-11-29)

- The hero search has a radio group, "What are you looking for?": **Flights** (default), **Flights + hotels**, **Hotels**. Radix `RadioGroup` (arrow keys, one Tab stop), 44 px items, no name, so it sends nothing itself. It is a choice before submit and is not kept in the URL. Component: `src/components/home/journey-choice.tsx`; URLs: `src/search/stays/journey-href.ts`.
- Flights is the form's own GET to `/explore`, untouched (works without JavaScript). The other two take over the submit and use the stays URL shape the stays page already reads: `/stays?destination&destinationCode&checkIn&checkOut&dates=confirmed&adults`, plus for Flights + hotels `with=flights&origins&destinations&earliestDeparture&latestReturn`.
- A stay needs one place. If the search names none, several, "Anywhere" or a region, the link carries no destination and no dates and `/stays` opens on its own start screen, so a hotel is never guessed from the first of a list.
- Hotel data is unchanged and says what it is: results come from the stays provider the app has (LiteAPI sandbox or the stored snapshot). Where there are no stored hotel prices the stays page already says so. No provider was added.
- **Booking.com is not added.** It needs an affiliate or partner API agreement and credentials we do not have; this task adds no provider.
- Phone budget: at 390x844 the Search button's bottom edge is at 699 px. To pay for the 44 px row the phone hero was tightened (gaps, and the one-line promise at text-sm); desktop spacing is unchanged.

## Discover showed no priced places (2026-11-29)

- Cause: not the pin provenance change (`pinProvenance` only picks a word; it filters nothing). The dev server runs `kiwi-mcp` with the in-memory store, which starts empty. A page view of a non-mock source only reads the cache and never builds, so there was no snapshot: 0 globe chips, and "Popular right now" said "We are fetching today's prices". Job 5 also made Popular now refuse `mock` provenance, so even fixtures could not fill it.
- Rule (`src/discovery/demo-fallback.ts`): when local memory mode has no stored snapshot and NODE_ENV is not production, the page reads the fixture snapshot and labels it. `StagePage.demo` is true; provenance is `mock`, so pins say "demo data" and Popular now cards say "Demo data, not a real price". Never in production, never when a stored snapshot exists, never as stored or live.

## Only home-airport flight data is stored (2026-11-29, owner decision)

The six home airports are KSC (Kosice), BUD (Budapest), BTS (Bratislava), VIE (Vienna), KRK (Krakow), TAT (Poprad), in `src/core/home-airports.ts`. A flight offer row, route graph edge or route aggregate is written only when `isHomeRoute(origin, destination)` holds, that is, one end is a home airport. Anything else is still answered to the page for that visit and never persisted. Reason: the database is for the places the owner's visitors fly from; a stored LIS to MLA price helps nobody and grows the store. The guard sits where writes happen: `KiwiReadPath.fetch` (cache and row) and `guardHomeRoutes` in `src/db/home-route-guard.ts`, applied to every repository set built by `getRepositories()` (Postgres and the memory fallback). Existing rows are not deleted and no migration is run. The From default is now `BUD,KSC`. `guessOrigin` (time-zone guess) is unchanged: it can still name a non-home airport, which is only a starting value the visitor can change.

## No demo data; fetched data saved locally (2026-11-29, owner decision)

- **Demo fallback removed.** `src/discovery/demo-fallback.ts` and its call in `load-stage.ts` are deleted, with the `StagePage.demo` field, the "Demo data" label and wording on Popular right now cards, and the `allowDemo` option. Local mode with nothing stored now shows the honest empty state: no pins with prices, "We are fetching today's prices" in Popular right now, and places without a price stay unpriced. The fixtures files stay, for tests and for the explicit `mock` data-source switch only. Tests that asserted demo data (`demo-fallback.test.ts`, the "demo data rule" in `popular-now-data.test.ts`) now assert the empty state, because the product must never show a number that is not a real quote, even on a developer machine; a demo figure on a laptop got copied into screenshots and read as real.
- **Why a Popular right now card showed no price on opening.** The card's figure comes from a stored Kiwi lookup for one exact trip (origin, destination, dates, party, currency). The destination page read a different thing, the month calendar of day prices, found nothing for that pair, and drew nothing. `loadStoredFlightPrice` (`src/discovery/stored-flight-price.ts`) now reads the stored row by the same key (no provider call), and the page says "No stored price yet for this place. Search it to fetch one." when there is none. The card also links to the destination page ("About <place>").
- **Local save.** In development without `DATABASE_URL`, `withLocalFile` (`src/db/local-file.ts`) wraps the memory store and writes the Kiwi offers rows and the LiteAPI hotel, rate and flight rows to `.local-data/fetched.json` (ignored by git), each with its own fetch time, replayed at start. Append-only (one row per key; nothing removed when memory expires a row). Home-airport guard still applies first. Tests and production never use it; production still uses the database and never writes a local file.
- **compact-search test** expected the old VIE default; the From default is BUD,KSC since the home-airport decision, so the expectation changed with that reason in a comment.

## Round trip wording and the stored/live mark (2026-11-29)

- The return airport is read from the offer (`inbound.segments[0].origin` on an Explore trip; `PricedCandidate.returnFrom` for best options) and never assumed to be the destination. When the offer does not state it the card says "return airport not stated"; a one-way fare says "one way, no return". Stored best-option rows and Popular right now cards do not carry a return airport today, so they say "not stated" until the loader fills `returnFrom`.
- A card whose origin is one of the six home airports says "Stored: price from storage". Any other origin says "Live from the flight data server (MCP), not stored" in words; it is not hidden. Searches from other origins (for example JFK) are fetched live through the MCP later.

## Saved-search example: cap of 200 and a 7-day step (2026-11-29)

- One example may expand to at most 200 concrete searches (`MAX_CONCRETE_SEARCHES`). The owner example alone describes 1056, so the cap bites at once; the result carries `total` and `leftOut` (856 there) so the page can say what was not searched. Nothing is dropped quietly.
- Departures step 7 days by default (`DEFAULT_DEPARTURE_STEP_DAYS`), so a weekly sample of a five-month window is 22 dates, not 153. The owner can lower it, down to 1; a smaller step reaches the cap sooner.
- Order, which decides what survives the cap: departure date, then origin, then nights. The first 200 are therefore the earliest departures for every origin and length. A fairer spread across the window is a later choice.
- Overlapping trip lengths (5 +/- 3 and 10 +/- 3 share 7 and 8 nights) are merged, never searched twice. A tolerance of 0 is refused; a range never goes below 1 night.

## Prices are for the time of the search (2026-11-29, owner decision)

- An explicit search (a page search through `liveSearch`, and `loadBestOptions` for the visitor's own search) shows a stored flight offer only if it is at most 12 hours old (`EXPLICIT_SEARCH_MAX_AGE_MS`; the owner first chose 1 hour and then asked for 12 hours). An older one triggers one live lookup for those exact dates, inside the page budget and the 6-live-call cap per page view. Background refresh and the Popular right now cards keep the 12-hour window (`FLIGHT_MAX_AGE_MS`).
- The choice is the pure `storedOfferChoice(ageMs, maxAgeMs)` in `src/core/freshness.ts` (the caller passes the age; no clock). `KiwiReadPath.lookup(lookup, { maxAgeMs })` takes the window per lookup; the default is unchanged. The page search sets `storedMaxAgeMs` on the dependencies, which the orchestrator passes on the flight query.
- If the live lookup fails or is cut off by the budget, the stored offers are returned flagged `liveCheckFailed` with `fallbackLabel`, "checked 6 h ago, live check did not finish" (existing `checkedAgoLabel`). On a page search the offer's source reads "Kiwi.com, checked 6 h ago, live check did not finish"; best options carries `coverage.fallbackNote` and adds it to the summary. A stored price is never shown as current.
- Dates are exact: the storage key holds the departure and return dates, so a stored price for other dates is never read.
- Not done: the Explore page's own wording was not changed (components belong to another agent); it can read `coverage.fallbackNote`.

## Next phase, not built: a saved search profile (2026-11-29, owner idea)

The visitor saves example searches, for example from BUD, KSC, VIE, BTS to anywhere, May to September, trip length 5 days plus or minus 3, or 10 days plus or minus 3. The app runs them in the background (home-airport origins only, inside the daily refresh budget) and keeps the cheapest result per profile, shown with its age and the stored or live mark. Open questions for the build: the number of profiles per visitor, how often each runs, how a plus-or-minus range turns into exact date pairs (each lookup stays one exact pair), and which budget it spends.

## Stale flight refresh job (2026-11-29, owner request)

- Job `flights.refresh-stale` (`src/jobs/refresh-stale-flights.ts`, registered in `src/worker/main.ts`). One run lists the stored home-route flight rows whose stored fetch time (`observedAt`) is older than 24 hours, oldest first, and re-fetches each through `KiwiReadPath` with the row's exact dates, inside `runAsRefresh` so it spends `KIWI_REFRESH_DAILY_BUDGET` and goes through the MCP client's one-call-a-second pacing. One lookup per row per run; the list is read once at the start, so rows that turn stale during the run wait for the next run. Rows whose departure already passed are skipped (the nightly cleanup owns them).
- Stops when the list is empty (one log line), the refresh budget is spent (one warning naming `mcp.refresh`, the calls used and the reset time), or 20 minutes have passed. It runs only in the worker; no page triggers it.
- Schedule: every `FLIGHT_REFRESH_EVERY_HOURS` (default 6), first run after a random delay of up to a tenth of the interval so restarts do not stack; the dedupe key is the window.
- Switch: `FLIGHT_REFRESH_ENABLED`. Unset means on in development and off in production and test; setting it true turns it on in production. `DISCOVERY_REFRESH_ENABLED` is unchanged and separate.
- New repository method `KiwiOffersRepository.listObservedBefore(cutoff)` (memory, Postgres, local file, home-route guard). Read only; nothing is deleted.

## Refresh run keeps going; Popular right now round-trip words (2026-11-29, owner request)

- A `flights.refresh-stale` run no longer reads the stale list once. After each batch it lists the stale rows again (rows not already tried in this run) and continues, until none are left, the refresh budget is spent (one warning line), or the 20-minute run limit is reached. Then it waits for the next 6-hour window.
- The recommended trips on the home page (the stored recommendation list) now show the same round-trip words as search results: the origin and "back from <airport>", read from the stored item's `returnFrom`. Lists stored before this field existed, and offers that did not state it, read "return airport not stated". The cause of the missing wording: the list item carried no origin or return airport, and the row component printed only the destination and price.

## Connections up to 3 stops; Anywhere starts with countries (2026-11-29, owner request)

- **Connections.** Trips from the home airports may have up to 3 connections (`MAX_CONNECTIONS`, `withinStops` in `src/core/best-options.ts`). The live Kiwi calls send `max_sector_stopovers: 3` (best options and the main flight search; direct-only still sends 0). Stored and live offers with more than 3 on the worse direction are dropped in the loader and again in `rankBestOptions`. Order: price, then stops, then departure date (then per-person figure, origin, destination), so equal inputs always give one order.
- **Anywhere, country first.** `cheapestByCountry` (`src/core/country-prices.ts`, pure) groups priced offers by the destination airport's country (`resolveAirport(code).country`, ISO alpha-2) and keeps the cheapest per country, ordered by currency, price, stops, country code. An airport with no known country is left out; one currency per country, never mixed. `StagePage.countryPrices` carries the list from the stored discovery snapshot when Anywhere has no country; `loadCountryPricesForPage` adds live prices for countries still missing (one representative airport per country, largest first, through the best-options loader, so storage first and at most 6 live calls per page view).
- **Not done here:** components are off limits, so the rail still prints "Anywhere is a lot of places..." until the UI renders `countryPrices` (and the live list) and links each country to `country=<adm0>`.

## Home seed job fills Popular right now (2026-11-29, owner request)

- **Batch size 6.** Kiwi takes a comma list with `one_for_city`; 6 places per call keeps an answer small enough to parse and a failed answer cheap to ask again. One call per origin per batch (never a comma list of origins). 28 places and 2 origins is 10 calls per run, well inside the refresh budget of 60 a day.
- **Window.** Departures 2027-08-01 to 2027-08-31, 7 nights, 1 traveller, EUR: the default window the home page's stored Popular reads.
- **Skip rule.** Before an origin's batches, rows stored for that origin in the window are read; a destination whose row was observed under 12 hours ago (the explicit-search age) is left out of the batch. Rows older than that are asked for again. A failed batch is asked again up to `KIWI_ANSWER_ATTEMPTS`, then skipped.
- **Budget.** Calls run inside `runAsRefresh`; when the refresh budget is spent the run stops with one log line. No new client: the existing MCP client paces the calls.

- **No origin pre-fill from localStorage.** The default is KSC,BUD for everyone. A remembered `voyagr.lastOrigins` silently replaced it after load, which the owner saw as the From field changing by itself. The key is still written on submit, but not read back; the address and the saved home airport remain the only ways to change the starting origin.
