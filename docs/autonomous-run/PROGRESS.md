# Progress (autonomous run: MCP-only flights)

Branch: feat/mcp-only-flights (created from feat/voyagr-autonomous-product-completion @ 21cb1e7).
Not pushed. `main` is untouched.

## Acceptance items

- [ ] Kiwi MCP adapter with recorded-fixture contract tests; FLIGHT_PROVIDER=kiwi-mcp default
- [ ] 12 h read path (Redis, Postgres, MCP, stale fallback), single-flight, limiter, circuit breaker, daily budget
- [ ] Nightly cleanup of past-dated rows, with aggregates kept
- [ ] Route graph and offers in Postgres with migrations and contract tests
- [ ] Hub and nearby-airport comparison, total-cost maths, self-transfer warning
- [ ] Price-drop detection and notification (existing channels), tests
- [ ] Globe makes zero MCP calls while rotating; click opens prices; e2e
- [ ] Lazy recommendations under the 12 h rule
- [ ] npm run verify and test:e2e pass; docs updated
- [ ] DECISIONS.md complete (this file exists)

## Iteration log

- Iteration 0: branch created, DECISIONS.md and PROGRESS.md written.
- Slice 1: Kiwi MCP client (timeout, retry, circuit breaker, budget) and kiwi-mcp flight adapter with fixture contract tests; env default kiwi-mcp. Docs and cache not yet.
- Slice 2: 12 h flight freshness policy and "checked N h ago" label; Kiwi read path (cache, Postgres `kiwi_offers` via migration 0016, MCP, stale fallback, no_data) with single-flight (in-process map, optional Redis lock); memory/Postgres contract test. Not yet: nightly cleanup, Redis daily budget, wiring into visitor pages.
- Slice 4: pure hub and nearby-airport comparison in src/core/hub (candidate table with distance-banded transfer estimates, total-cost compare with exact integer thresholds, self-transfer warning key); seeded property tests. No UI, no MCP calls.
- Slice 3: migration 0017 (route_graph, route_aggregates); route graph, aggregates and past-departure delete in memory and Postgres repositories with a contract test; pure prune (src/core/cleanup/prune.ts); job cleanup.nightly with a daily UTC scheduler (CLEANUP_UTC_HOUR, default 3), zero provider calls. Postgres contract not run against a real database.
- Slice 5: pure price-drop baseline and detection (src/core/alerts), migration 0018 price_alerts with memory/Postgres repos and contract test, delivery via in-app, web push and console email (src/notifications/price-drop.ts). Not yet wired into a lookup path.
- Slice 8a: kiwi-mcp now resolves to the 12 h read path (KiwiCachedFlightProvider) in the registry; legacy flight providers refused in production without the opt-in. One orchestrator freshness test still expects the old 30 min limit.
- Slice 7: lazy recommendations: `RecommendationService` (src/search/recommendations.ts) serves a stored list under 12 h with zero MCP calls, else one `anywhere` + `one_for_city` call guarded by a daily call budget; pure list build in src/core/recommendations; migration 0019 `recommendation_lists` (memory/Postgres); `RecommendationsList` UI with fixed min-height and skeleton rows. Not yet wired into a page or API route.
- Slice 6: lazy globe. `/api/globe-routes` reads only the stored route graph (zero-provider/MCP test); stored arcs merge into the existing arc layer via stage-host; clicking a route runs the 12 h read path through `/api/route-offers` in `RouteOffersPanel` (skeleton, Kiwi link, "checked N h ago", honest failure, cancel on click-away). Not yet: the panel is not mounted from a globe click, viewport bounds not sent, no browser check.
- Slice 9: typecheck clean. A click on a route arc opens `RouteOffersPanel` (stage-host dialog, dates from the URL); stage-host test proves zero price calls before the click and one after. Browser check on a production build: a drag made only tile requests, none to mcp.kiwi.com or route-offers; the click made one `/api/route-offers` call and opened the dialog.
- Slice 5b: price-drop detection wired into the 12 h read path (fresh MCP answer only, no timer); observer in src/watches/price-drop-observer.ts, in-memory baseline store, listActive on watches.
- Slice 10: hub saving and lazy recommendations wired into pages. Explore shows "Cheaper from X: save ... including a ... transfer (estimate)" from stored prices only (`src/search/hub-saving.ts`, EUR only, material thresholds from `src/core/hub`); home shows `RecommendationsList` fed by `peek` on render and a server action that builds through the service only when stale. Test: fresh list makes zero MCP calls; no page or loader imports the MCP client. Not verified in a browser.
- E2E triage: 29 failures from the first full run classified (1 real layout-shift bug in the filter rail, 9 tests updated to the explore/stays redesign, the rest load-induced at 8 workers). Fixed and re-run at `--workers=2 --repeat-each=2`: all pass. See DECISIONS.md "E2E triage".

## Verification log (N2; counts copied from real output)

- 2026-11-28 `npm run typecheck`: exit 0.
- 2026-11-28 `npm run lint`: exit 0.
- 2026-11-28 `npx vitest run --testTimeout=60000`: 271 files passed; 3192 tests passed, 3 skipped.
- 2026-11-28 `npx prettier --check .`: exit 0 after excluding docs/imagery-options.md and docs/autonomous-run/OWNER-NOTES.md (owner-owned files, see .prettierignore).
- 2026-11-28 `npx playwright test --workers=4` (production build, chrome): 298 passed, 1 failed (mobile-chrome 'narrows results without searching again'), 1 skipped. Failing test not yet fixed; see E2E-TRIAGE.md.
- 2026-11-28 `npx playwright test tests/e2e/search.spec.ts -g "narrows results without searching again" --project=mobile-chrome --repeat-each=3` (production build, chrome, clean worktree of HEAD with the test fix): 3 passed at --workers=2 and 3 passed at --workers=4. Before the fix it was 3 passed at --workers=2 (did not reproduce). See E2E-TRIAGE.md.

## N7 UI pass (new surfaces)

Checked in Chrome at 1440, 768 and 390 on a throwaway preview page of each state (not committed). No horizontal overflow at any width. Screenshots: `docs/autonomous-run/screenshots/before-preview-{1440,768,390}.png` and `after-preview-{1440,768,390}.png`.

- Hub saving line: now a bordered sunken row; "(estimate)" in caution ink (still a word).
- Recommendations: fixed a real bug where the background refresh never finished under React strict mode (skeletons stuck on "Updating"); a finished empty list shows a message instead of skeleton rows; prices read "from X".
- Route offers panel: dates formatted ("4 Mar 2027, 07:15"), "direct / 1 stop" instead of "0 stops", legs as a labelled list, tabular price, 44px booking link, skeleton height matches an offer, unrefreshed note in caution ink, failure message in a bordered note. Dialog uses card radius and floating shadow; Close button had a nonexistent focus-ring token with the outline removed, now a 44px target with the global focus ring.
- Not done: Home and Explore pages in the real app could not show these surfaces (no database reachable, no stored prices); the globe arcs, camera and price-drop email were left alone.

- 2026-11-28 N1/N8: reran the 29 earlier e2e failures on a clean worktree of main (39d2387, own npm ci, 4 workers): 0 failed, 28 passed, 1 not run (stays-start spec does not exist on main). None is a pre-existing main failure; branch fixes are 74c84f9 (real layout bug), a0409e1 (specs updated for the redesign) and 61bdf22 (mobile filters race). e2e-run3 had 1 failure, not 0. Worktree removed. See E2E-TRIAGE.md.

## Final verification pass (2026-11-28)

- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0 after removing the ignored build folder `.next-n7` left by the UI pass (eslint was reading its generated bundles).
- `npx vitest run --testTimeout=60000`: 271 files passed; 3193 tests passed, 3 skipped.
- `npx playwright test --workers=4` on port 3200 (production build, chrome), full suite: 298 passed, 1 failed, 1 skipped. The failure was `pages.spec.ts` "does not move the search bar when the page hydrates" (1849px, under load). Cause: the test took its baseline at commit time, before layout, so it could read a false starting point. Fixed in `6e7c4db`: the baseline now clears the hero measurement and reads the fallback in one step. Repeated under load: 8 of 8 passed (`--workers=4 --repeat-each=4`). The full suite was NOT re-run after this fix.
- Not run: `npm run build` in this pass; the earlier production build check (with FLIGHT_PROVIDER=kiwi-mcp) passed before the last UI commits.
- 2026-11-28: typedRoutes fix: asRedirect/asHref in src/lib/route.ts at 11 runtime-path sites; tsc 0, vitest src/app src/components 76 files / 682 tests passed, build exit 0 with NEXT_PUBLIC_APP_URL=https://example.com (the localhost:3300 value fails env.ts's production loopback check).
- 2026-11-28: schema verification: scripts/migrate.mjs checks every migration-created table with to_regclass and prints database/user/schema/search_path/migration count (never the URL), exit 1 on missing; src/db/schema-check.ts wired into worker start (exit 1) and /api/health (degraded 503, database.schema); vitest src/db src/worker src/app/api/health 13 files / 137 passed, 3 skipped; tsc 0, eslint 0.
- 2026-11-28: Kiwi logs say why in the line text; web and background-refresh budgets split (refresh 60/day, one stop line); DISCOVERY_REFRESH_ENABLED defaults to false. Real VIE-AYT 12-19 Dec, 2 adults, EUR: 15 offers, 823 ms, 1 MCP call (1 of 10 allowed). tsc 0, eslint 0, vitest src/providers src/cache src/lib: 711 passed in 54 files.
- 2026-11-28: bounded stage page: every repository call has a DB_QUERY_TIMEOUT_MS (3000) deadline (src/db/bounded.ts, DEPENDENCY_UNAVAILABLE), /explore and / render within a 4 s budget with an honest notice (none stored / did not load in time / prices last checked N h ago), local memory mode line when no database (never in production unless LOCAL_MODE=true). tsc 0, eslint 0, vitest src/discovery src/components/discovery src/components/home src/db src/app/(stage) src/lib: 64 files / 627 passed, 3 skipped. Live page against the unreachable database: 200 in about 0.9 s.

## Production and local Kiwi prices (fix/prod-kiwi-prices, 2026-11-28)

- Commits: 788d4f1 (migration and schema checks), dd6fc07 (Kiwi logs, refresh budget, refresh off by default), 6c8ca6a (bounded store reads, stage deadline, honest states, local memory mode), 0feec60 (refresh budget through env.ts). Not pushed.
- `npx vitest run --testTimeout=60000` on 0feec60: 277 files passed; 3230 tests passed, 3 skipped.
- `npm run typecheck` and `npx eslint` on changed files: exit 0.
- `npx playwright test --workers=4` (production build, chrome), full suite on 0feec60: 298 passed, 1 failed, 1 skipped. Failing: mobile "the trip summary on a phone" (4 s page budget under load). Alone with --workers=1 --repeat-each=3: 3 passed.
- Real searches (local dev server, port 3300): VIE to AYT 12 to 19 Dec, first load "Live prices did not load in time" (about 11 s); second and third loads "51 trips match". VIE to Anywhere without a country: asks for a country.
- Real Kiwi call (direct, 1 call): VIE to AYT 12 to 19 Dec returned 15 offers in 823 ms.

## Big task (started 2026-11-29): real prices, airports, multi-place search, Explore and landing redesign

Status per acceptance item (ticked only after a real run):

- [ ] Job 1 real prices: start check for missing tables (partly done in 788d4f1); shared Kiwi budget across web and worker (not done: budget is in process memory); 429 backoff with jitter and retry-after (not done); page never blocks more than a few seconds (partly: 4 s stage deadline, 6c8ca6a); local memory mode (done, 6c8ca6a); real searches VIE to Anywhere, VIE to AYT, VIE to MLA, KSC to Anywhere with numbers (not done).
- [ ] Job 2 full airport catalogue from a free open dataset, generated and committed; KSC, TAT, DEB, BTS, BUD, VIE found by IATA, city, name and country (not started; current list is about 330 hard-coded places).
- [ ] Job 3 several places in From and To, options first sorted by price, explorer below, greyed unpriced rows, keyboard, mobile and URL restore, real multi-origin run (not started).
- [ ] Job 4 Explore redesign with tokens, globe, cards, filters, form, states; screenshots at 1440, 1024, 768, 390 (not started).
- [ ] Job 5 landing page redesign; Lighthouse mobile 90 or the real number (not started).
- [ ] typecheck, lint, unit tests, e2e at 4 workers, production build with FLIGHT_PROVIDER=kiwi-mcp (last full e2e on main: one timing-dependent failure, the phone trip summary).
- [ ] Reviewer subagent final pass with no defects (not started).
- [ ] PROGRESS.md, DECISIONS.md, HANDOFF.md with the exact Railway steps (this section is the start).

Open problems: production Explore returns 3 trips with "Too many requests" repeated; the source (our limiter or Kiwi) is not yet identified. A blank To runs no search. Kosice (KSC) is not in the catalogue. Production tables missing: Railway steps are in HANDOFF.md (5d02000).
Next step: Job 1 B. Identify who answers "Too many requests" (our limiter or Kiwi) and log it with the limiter name, calls used, budget left and retry-after.

### Findings (2026-11-29)

- "Too many requests": our own limits, not Kiwi's. The visitor text is the default RATE_LIMITED message (src/lib/errors.ts). Two sources: the MCP daily budget (200 calls per process per day, in memory, src/providers/mcp/client.ts) and the day-price loader's per-minute limit (120 per minute per process, src/search/day-prices.ts:81). Kiwi itself has not returned HTTP 429 in any of our runs.
- Airport catalogue: src/providers/fixtures/airports.generated.json already holds 4,008 airports from OurAirports (scripts/build-airports.mjs), and it contains KSC, TAT, DEB, BTS, BUD, VIE, MLA and AYT. KSC is missing from the search, not from the data: the From/To lists use the hard-coded destination list (src/search/destination-names.ts). Job 2 is therefore a search and wiring job, not a data download.

## Job 2, search side (2026-11-29)

- Cause of "KSC not findable": `listAirports()` kept only `large_airport` rows plus fixtures, and KSC and TAT are medium. It now lists every airport in the generated catalogue (4,008). The From/To suggestions use the new pure `searchAirports` (src/search/airport-search.ts): exact IATA, short code prefix, city prefix (also local names such as Wien), city word, airport name, country, substring; accents folded with NFD.
- New pure modules: `nearby-airports.ts` (haversine km from catalogue coordinates; KSC lists TAT about 83 km, DEB, BUD), `airport-cities.ts` (explicit table of 13 multi-airport cities, `expandCity`).
- Tests: src/search/airport-search.test.ts (catalogue uniqueness and ranges over 4,008 airports, KSC/TAT/DEB/BTS/BUD/VIE by code, city, name, country, Wien, nearby, city groups). vitest src/search src/providers/reference src/components/search: 46 files, 603 passed. tsc 0, eslint 0.
- Not wired yet: the nearby list and the city expansion (London -> all airports) are not used by any page or form; the page now receives 4,008 suggestions instead of about 330 (payload larger). Explore page not touched.
- Note: the brief's "POP (Poprad)" is wrong: Poprad is TAT; POP is Puerto Plata.

### 2026-11-29 Job 1 rate limits (budgets, backoff, single-flight)

- Refusals log once per window with limiter, used, left and reset (`mcp.web`, `mcp.refresh`, `day-prices`). MCP daily and day-price per-minute budgets use Redis INCR/EXPIRE when REDIS_URL is set, in-memory otherwise. 429 backoff (1 s base, 30 s cap, jitter, Retry-After, 2 retries). Identical concurrent MCP calls share one attempt.
- New tests: window-budget 5, rate-limit 8, read-path rate-limited refresh 1. `npx vitest run src/providers src/cache src/search --testTimeout=60000`: 74 files, 1040 tests passed (before the new read-path test was counted: see commit). `npx tsc --noEmit` exit 0; `npx eslint` on src/lib, src/providers, src/cache, src/search/day-prices.ts exit 0.
- Not verified: Redis on Railway (only a fake counter store was used); the real server's Retry-After (the SDK error exposes no headers).

### Real-run evidence (local, 2026-11-29, HTTP, no browser)

- VIE to AYT 12 to 19 Dec: prices rendered in about 2.1 s (€432.34 and others).
- VIE to Anywhere, no country: honest message in 0.6 s.
- VIE to MLA (5 Dec to 18 Feb, 4 to 14 nights, maxBudget 6500): first request "Live prices did not load in time" at 4.7 s. The background search finished after 28 s (13 provider calls, 51 candidates). A later request rendered MLA prices (€331 per person, €661 for two), but took 120 s, because the page also waits on the price calendar, which calls Kiwi month by month and is not bounded by the page budget.
- Kiwi answers with "currency": null for empty results (for example 28 Dec to 1 Jan). The schema rejects them as "unrecognised", so those dates log a failure. Schema bug, to fix.
- 2026-11-29 Kiwi empty-answer schema fix: currency and passengers are nullable in the envelope; a non-empty answer with null currency is still unrecognised (detail names currency); an empty one is zero offers; server_error unchanged. 3 new tests in kiwi-mcp.test.ts. vitest src/providers/flights: 11 files, 200 tests passed. tsc 0, eslint 0.

### 2026-11-29 Explore page never waits on Kiwi (the 120 s page)

Awaits on the Explore render path that could reach Kiwi or storage, before and after:

- `src/app/(stage)/explore/page.tsx` (the strip): `<FlexDatesSection>` was an async server component awaiting `loadFlexForTrip` -> `loadFlexDates` -> `loadMonthDayPrices` -> one Kiwi call per month, paced and retried, no deadline. This was the 120 s. Now: stored prices only (`storedOnly`), loaded in the page's parallel extras block under `loadExploreFlex` (1.5 s deadline), rendered with `preloaded`.
- same file, imagery (`resolveImagery`), stay links (`loadStayLinksForTrips`, which also awaited `getActiveDataSource()` outside its deadline), signed-in trips (`getCurrentUser()` was unbounded), `findHubSaving` (DB reads, no deadline): all now run side by side in one `Promise.all`, each under `withDeadlineOr` at 1.5 s. The worst case after the stage is 1.5 s, not the sum of five waits.
- `src/discovery/load-stage.ts` awaits (db probe, user, preferences, live search, snapshot) are unchanged: already inside the 4 s stage budget.
- The destination page (`src/app/destinations/[code]/page.tsx`) still loads the strip with provider calls; out of scope here.
  Measured (local server port 3300, no browser, VIE to MLA 5 Dec to 18 Feb, 2 travellers, 6500 budget): 1.77 s, 1.58 s, 1.53 s (HTTP 200, "trips match"). Before: 120 s. A truly cold run (nothing cached) is bounded by 4 s stage + 1.5 s extras = 5.5 s.
  Tests: `src/search/explore-flex.test.ts` (4): a calendar that never answers returns at the budget with one line; stored month makes zero provider calls and no line; empty store makes zero provider calls and exactly one line. `npx vitest run src/discovery src/search "src/app/(stage)" src/components/search`: 70 files, 820 tests passed. tsc 0, eslint 0.

## Job 3 B: best options ranking and list (2026-11-29)

Real Kiwi check (3 of 6 calls used, spaced 3 s, 2 adults, EUR, 5/12/2026 to 18/02/2027, nights 4 to 14):

- `flyFrom "KSC,BUD,VIE"`, `flyTo "AYT,MLA"`, range via departureDate/departureDateTo, nights_in_dst_from/to: accepted, 15 offers, 5995 ms, error null. Only the 15 cheapest overall came back: all MLA (VIE/BUD), 82 to 93 EUR, none for KSC or AYT. One call does not give one row per pair.
- Same plus `one_for_city: true`: accepted, 2 offers (best per destination city: VIE-MLA 83, VIE-AYT 262), 1990 ms. Per destination, not per origin.
- `flyFrom "KSC"`, `flyTo "AYT,MLA"`, `one_for_city: true`: accepted, 2 offers (KSC-MLA 260 with 1 stop each way, KSC-AYT 572 with 2 stops), 1474 ms.
- Not tried (no need): a failing shape. Caveats: with several origins the server mixes airports in one trip (BUD out, VIE back), so a pair must be read from outbound.from and inbound.to; and the price field does not say whether it is per person or for both adults (the adapter already decides that).
- Built: `src/core/best-options.ts` (ranking, 9 tests) and `src/components/search/best-options-list.tsx` (6 tests). `npx tsc --noEmit` exit 0; eslint on the four files exit 0; `npx vitest run src/core src/components/search`: 629 passed, 1 failed (explore-search-form.test.tsx "Search button disabled while From is empty", the other agent's file in progress, not mine).
- Page wiring (`src/app/(stage)/explore/page.tsx`) NOT done: left as a TODO because that file and the form belong to another agent. Wiring needs: a loader that maps stored month prices to `PricedCandidate[]` (nights from the dates, `transferIncluded: false`), `pairs` from the From x To lists, `onSelect` to set the explorer's pair, `compareHref` to the Explore URL for that pair.

### 2026-11-29 Job 3 A: several places in From and To

- New: `src/search/place-list.ts` (pure comma-list parsing, limits 5 and 10, messages), `src/search/place-search.ts` (airports, multi-airport cities via airport-cities.ts, countries, Anywhere and regions), `src/components/search/place-chips-input.tsx` (chips, combobox, Remove buttons). Changed: `schema.ts` (lists read first, field errors, `limitDestinations` option), `search-fields.tsx` (`multiPlace`), `explore-search-form.tsx` (blank To message), `load-stage.ts` (limit on for visitor input).
- Tests: place-list 13, place-search 5, place-chips-input 10 (new); explore-search-form updated. `npx vitest run src/search src/components/search src/discovery --testTimeout=60000`: 74 files, 854 tests passed. `npx tsc --noEmit` exit 0; eslint on changed files exit 0.
- Not wired to the results: the results list is another agent's job; the search runs every origin and destination in the lists through the existing `request.profile.origins` and `request.destinations`, but no multi-origin results view was built or run here. No browser run, no build, no e2e. Discover's panel still uses the single-line field.

### 2026-11-29 Job 3 C: best options wired into Explore

- Wiring: `BestOptionsBlock` (client) is the first block of the Explore page, in the left column above the search form and the globe slot. It shows for a named-places search with more than one pair on real Kiwi prices. Choosing a row pushes `fOrigin` and `fDest` (a filter on the search already on the page, no new search); "Compare dates" opens that single pair.
- Call shape: `src/search/best-options-loader.ts`. One `search-flight` call per origin (`flyFrom` one airport, `flyTo` the comma list, `one_for_city: true`, departure range, nights range), through the existing `KiwiReadPath` (stored first, 12 h, then live). Cap: 6 live calls per page view; the rest read from storage. 1.5 s budget, then the page goes out with storage and says how many places are still running.
- Watch-link fix: the 10-destination limit now applies only to a submission marked `placeLimits=1` (hidden field of the explorer form). Watch links, the snapshot and hand-built links open with every destination.
- Real run (local dev server, port 3300, no browser): `/explore?origins=KSC,BUD,VIE&destinations=AYT,MLA,SPU&earliestDeparture=2026-12-05&latestReturn=2027-02-18&minNights=4&maxNights=14&passengers=2&currency=EUR&maxBudget=6500`: 9 rows, all priced (VIE to MLA 83.00 EUR cheapest, KSC to AYT 577.00 EUR dearest), 3 runs: 6.4 s, 4.7 s, 4.6 s. Text: "9 of 9 combinations checked, 0 waiting for a price check. 0 live checks made, 3 read from storage." The 4.5 s floor is the stage's own 4 s search deadline ("Live prices did not load in time"), not the best options.
- Tests: loader 7, page order 1, watch-link regression 3, origin filter 2. `npx vitest run src/discovery src/search src/components/search src/core`: 106 files, 1306 passed. tsc 0, eslint 0.
- Not done: no browser look, no e2e, no build; Discover's own form does not send the limit marker; the cold first-ever run was not measured separately.

### 2026-11-29 Job 4: Explore redesign

- Spec: docs/design/explore-redesign.md (palette, ratios, tiers, kinds, type, 8px grid, focus). Tokens in src/app/globals.css: `--color-kind-flights/stays/both`, `--color-tier-cheapest/good/expensive`, `--color-chip-surface`, `--color-focus`, `--space-1..6`, `--shadow-card-hover`; `--color-stage-sea` and `--color-stage-land` richer.
- Globe (colours, labels, legend only): price pins are rounded chips edged in their tier colour with a shape and a word; names with no price have a hollow dot; `src/components/discovery/price-legend.tsx`; tier from `src/discovery/chip-tier.ts` (same thresholds as best-options). Graticule not added (the style has no latitude geometry by design).
- Cards: best-options rows have a route line, stops, dates, total, tagged includes (flights quoted, hotel and transfer excluded), one primary action. Filters: two collapsible groups, active filters as removable chips. Incomplete-search box groups repeated issues into one line and a count. Loading skeleton matches the left column. Cookie bar: body `padding-bottom: var(--consent-h)`. Hero grid top-aligned so the globe is in view on load. Touch targets 44px on the Anywhere/Regions chips, nearby airports and Change search.
- Screenshots (docs/autonomous-run/screenshots): explore-before-{1440,1024,768,390}.png and explore-after-{1440,1024,768,390}.png. Note: use http://localhost:3300, not 127.0.0.1 (the CSP upgrade-insecure-requests stops the scripts, so nothing hydrates and no globe appears).

### 2026-11-29 Job 5: landing page

- Before/after screenshots: docs/autonomous-run/screenshots/landing-{before,after}-{1440,1024,768,390}.png (plus -full variants). Overflow 0 at all four widths.
- Defects: A pin label follows its flights source (src/discovery/pin-provenance.ts, 5 tests); B 44px targets (header, footer, stepper, date buttons, Regions, text fields, globe projection toggle; name-only globe labels get a 44px hit area through a pseudo-element); C globe zoom buttons sit mid-height inside the globe box on a phone, 44px.
- New hero: headline, one-sentence promise, From/To chips, dates, travellers, Search, three presets, price legend. Sections: Popular right now (stored real prices only, empty state in words), nearby-airport strip (hub maths, estimates, self-transfer warning), Watch this trip, How Voyagr works, how we label every price, All destinations by region, FAQ, footer. Cookie bar is a compact bottom-left card.
- Local storage: `voyagr.lastOrigins` only (comma list of up to five airport codes, written when the landing form is submitted). No other storage. Event counts (landing_search, preset_click, watch_signup_click) are one server log line with the event name, only when the visitor accepted the cookie choice.
- Lighthouse: NOT measured. A dev server on :3300 owns .next (a production build would break it) and no lighthouse runner is installed.
- Known: at 390x844 the Search button is just below the fold, and on a first visit the cookie card covers the lower part of the form.

### 2026-11-29 Job 5b: landing polish

- Search button bottom edge at 390x844: 670 px (was 799), above the cookie card (top 699). 1440x800: the cookie card is bottom-right (x 1088 to 1424), covers none of the form, button (587-643) or quick starts (711-755). Overflow 0 at both.
- Keyboard pass (Chrome, Tab): every stop had a visible ring except the search's own inputs; fixed. Contrast (sampled behind the text, median): h1 19:1, accent 11:1, promise 7:1, Search label 5.0:1 (min 4.96), presets 19:1, cookie text 19:1, legend words 19:1, field labels 4.9:1.
- og:image added (public/og/landing.png via scripts/generate-og.mjs). Screenshots: landing-after2-{1440,390}.png.
- tsc 0, eslint 0, vitest src/components src/app: 83 files, 717 passed.

### Status at the end of this run (2026-11-29)

- Done and committed on feat/real-prices-airports-explore: Job 1 B and C (shared window budget, 429 backoff, single-flight, stored value with age), Job 2 search side (full catalogue, accent-free search, nearby airports, city groups), Job 3 A (place chips, URL lists, limits, blank-To message), Job 3 B and C (best-options ranking, list, wiring, one call per origin with one_for_city, watch-link limit fix), Job 4 (tokens, globe colours, cards, filters, form, states), Job 5 (landing page, pin provenance, 44 px targets, fold and cookie fixes, og:image).
- Verified: typecheck exit 0, lint exit 0, unit tests 296 files, 3352 passed, 3 skipped. Production build with FLIGHT_PROVIDER=kiwi-mcp exit 0.
- Not verified: the full end-to-end suite on the final head. The run was stopped by the system for low memory (not by a test failure). Re-run with `npx playwright test --workers=4` once memory is free.
- Not done: Lighthouse score (no runner installed; needs a production server and the lighthouse package); the reviewer pass (needs browser time); contact address for the footer (needs your address); cookie card still covers part of the presets below 1280 px on a first visit; Popular right now is empty locally because local mode stores no real prices; Railway steps (database, variables) are in HANDOFF.md from 5d02000 and still apply.
- Real Kiwi evidence: VIE to AYT rendered prices (2.1 s); MLA with maxBudget rendered after the background search finished (1.5 s warm); best-options curl: 9 priced rows, 4.6 to 6.4 s cold.

### Cookie card below 1280 px (N10 item 5), first visit, http://localhost:3300/

Card is in the flow after the footer below xl. Rectangles [left, top, right, bottom], page coordinates, measured with getBoundingClientRect.

- 1024x768: card [12,3874,460,4005]; Search trips [48,587,784,643]; presets end at y 755. Intersections: none. Before: card [16,598,352,752] covered two presets and Search.
- 768x1024: card [12,4003,460,4134]; Search trips [48,577,720,633]; presets end at y 745. Intersections: none. Before: card [16,854,352,1008] covered date fields.
- 390x844: card [12,4832,378,4946]; Search trips [20,622,370,670]; presets end at y 886. Intersections: none. Before: card [12,699,348,832] covered two presets.
  Screenshots: landing-cookie-after-1024.png, -768.png, -390.png (first screen; card is below the fold by design).

### E2E triage (2026-11-29), 49 failures in e2e-final-clean.log

Run: production build of this head, suite environment, 2 workers, the eight affected spec files: 219 passed, 1 failed (mobile-chrome only). The log's 49 are 24 tests on two projects plus one mobile-only. Classes by distinct cause: 5 real bugs (11 test runs), outdated tests (about 30 runs), 2 flaky, 1 unresolved.

| Test (spec)                                                                                                                                                                                  | Class                                                     | Fix                                                                                                | Commit           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------- |
| accounts: saved preference becomes a default; typed beats saved                                                                                                                              | real + outdated                                           | saved home airport no longer replaced by the zone guess; chips read, not combobox text; zone fixed | ad6cfca, f21cd98 |
| search: opens on the world; answers where can I go; reorders on ranking; cannot yet compare; draws a globe; selects a country; nothing priced in Eritrea; destination reachable from the map | outdated (rail, rank links, country picker are Explore's) | goto('/explore'); price asserted in the card                                                       | f21cd98          |
| search: offers the lenses; picking a lens; keyboard                                                                                                                                          | outdated (lenses are quick starts)                        | quick starts; form filled, Search runs it                                                          | f21cd98          |
| search: submits the form; restores from URL; rejected form; flexibility presets; stays; watches; shared-globe 65                                                                             | outdated (no toggle; chips)                               | openSearch, chooseAPlace, chosenPlaces; two rejection paths                                        | f21cd98          |
| search: submits the form (typing VIE)                                                                                                                                                        | real                                                      | exact airport code is the first suggestion                                                         | af017e5          |
| search: selects a country (To follows)                                                                                                                                                       | real                                                      | To starts at the country's airports                                                                | 61e5723          |
| pages: Globe and Map switch; explore: zoom on a phone                                                                                                                                        | real                                                      | buttons drawn in the hero / beside the planet                                                      | fd6823d          |
| fresh Explore showed an error and took focus (found while reproducing)                                                                                                                       | real                                                      | validity read without events                                                                       | 8700986          |
| shared-globe 106 back to the front page                                                                                                                                                      | outdated (page reopens with origins)                      | pathname asserted                                                                                  | f21cd98          |
| search: puts every price on the globe (count 28 vs 33)                                                                                                                                       | flaky                                                     | count priced pins only, toHaveCount                                                                | f21cd98          |
| explore: keeps the ranking and the country in the URL                                                                                                                                        | flaky (passes alone and in the full run)                  | none; no failure reproduced                                                                        | none             |
| search: narrows to a destination (mobile-chrome)                                                                                                                                             | unresolved                                                | globe label layout hides every chip at 412px; off limits                                           | none             |

## Reviewer fixes (2026-11-29)

- Unknown airport code (blocks launch): `parseSearchForm` takes `isAirport`; the explorer passes `isKnownAirport` (catalogue). An unknown code is a field error on its own field ("QQQ is not an airport we know. Pick one from the list."), the other codes stay in the address, and `loadBestOptions` also drops unknown codes before any Kiwi call. Commit be04e40.
- Place chips: no empty role=alert (rendered only with text, aria-live removed); Enter on partly typed text picks the highlighted suggestion, else keeps the text and says "Pick a place from the list." Commit d371698.
- Unused eslint-disable in return-to.ts removed (ec0a251).
- Window budget: the expiry is set on the first increment and retried on later calls until it takes (5cf363c).
- Globe chips at 412 px: NOT fixed (see DECISIONS.md).
- Checks: tsc 0, eslint 0, vitest (components, search, lib, discovery, auth) 1563 passed.

### Phone globe chip (review item 6, 2026-11-29)

- Below 640 px a priced chip shows its price only; name, tier and source words appear on focus/tap (CSS, `.voyagr-chip-extra`). Decision in DECISIONS.md. Added a unit test that a priced chip beats an on-screen name at 412 and 1000 px.
- Targeted run, mobile-chrome, "narrows to a destination", --repeat-each=3 --workers=1: 3 passed, 0 failed. tsc 0, eslint 0, vitest src/components src/discovery: 102 files, 884 passed.

### Front page choice (2026-11-29)

- Hero search: Flights / Flights + hotels / Hotels radio group (`journey-choice.tsx`, `journey-href.ts`). Flights is the existing GET to /explore; the others go to /stays (Flights + hotels adds with=flights). Booking.com not added (needs an agreement and credentials), see DECISIONS.md.
- Browser, dev server :3300: Search bottom edge 699 px at 390x844, 709 px at 1440x900; radios 44 px high; ArrowRight moves and checks (Radix needs the key held, as a person does); Flights + hotels submit lands on /stays?with=flights. Screenshots: front-choice-390.png, front-choice-1440.png.

### Discover places restored (2026-11-29)

- Before: 0 priced pins, 0 Popular now cards (empty store, kiwi-mcp, no snapshot). After (local mode): 20 destinations in the page payload, 6 Popular now cards, all labelled "Demo data". Production unchanged.
- Tests: `demo-fallback.test.ts` (4), `popular-now-data.test.ts` (+3). tsc 0, eslint 0. 3 other failures in snapshot.test.ts and compact-search.test.tsx expect origin VIE and get BUD,KSC: the other agent's form-default change, not this one.

### Home airports storage rule (2026-11-29)

- `src/core/home-airports.ts` (six codes, `isHomeRoute`); guard in `KiwiReadPath` and `src/db/home-route-guard.ts` (wired in `src/db/index.ts`); `searchFormDefaults().origins` is `BUD,KSC`. No rows deleted, no migration. See DECISIONS.md.
- Checks: tsc 0, eslint 0, vitest src/search providers db core cache discovery: 152 files, 1902 passed.

### No demo data, local save, Popular right now (2026-11-29)

- Demo fallback removed (70b8463); destination page shows the stored price a card was made from or "No stored price yet for this place. Search it to fetch one." (91d1e20); local mode saves fetched Kiwi offers and hotel results to `.local-data/fetched.json` (11c414e); compact-search default test updated to BUD,KSC. Not verified in a browser: the destination page with a stored price (unit tests only).

### Round trips in words, stored or live (2026-11-29)

- `describeRoute` (`src/core/route-words.ts`) gives "Košice (KSC) → Antalya (AYT) · back from Antalya (AYT)" plus "Stored: price from storage" (origin is a home airport) or "Live from the flight data server (MCP), not stored". Shown by `RouteWords` on Popular right now cards, Best options rows and the Explore trip card (real outbound and inbound airports from the offer segments).
- Tests: `route-words.test.ts` (5), `route-words.test.tsx` (3). tsc 0, eslint 0, vitest src/core components discovery search: 170 files, 1797 passed. Not checked in a browser.

### Saved-search example expansion (2026-11-29)

- `src/core/profile-search.ts` (pure): `validateExample`, `expandExample`. Owner example (BUD, KSC, VIE, BTS to anywhere, 2026-05 to 2026-09, 5 +/- 3 and 10 +/- 3): 22 departure dates (153 days, step 7) x 4 origins x 12 distinct night counts (2..13) = 1056 searches; 200 kept, 856 reported as left out.
- Tests: `profile-search.test.ts` (11). vitest src/core 33 files, 458 passed; eslint 0. tsc reports one error in `src/app/api/route-offers/handler.test.ts` (another agent's work in progress, not this module).

### Prices for the time of the search (2026-11-29)

- Explicit searches (page search, best options) read stored offers only up to 1 hour old, else one live lookup for those exact dates; on failure the stored offer is returned flagged with "checked N h ago, live check did not finish". Background and Popular right now keep 12 h. Pure choice `storedOfferChoice` in `src/core/freshness.ts`. See DECISIONS.md.
- Tests: freshness (3), read path (5), best options loader (4). Not checked in a browser; the Explore page wording for `coverage.fallbackNote` is not wired (components off limits).

### Stale flight refresh job (2026-11-29)

- `flights.refresh-stale` re-fetches stored home-route rows older than 24 h, oldest first, within the refresh budget and a 20-minute run limit; scheduled every 6 h (FLIGHT_REFRESH_EVERY_HOURS) with jitter; FLIGHT_REFRESH_ENABLED default on in development, off in production. See DECISIONS.md.
- Tests: `src/jobs/refresh-stale-flights.test.ts` (7). tsc 0, eslint 0, vitest src/worker cache providers db jobs: 63 files, 798 passed.

### 12-hour explicit search window, Popular round-trip words, continuous refresh (2026-11-29)

- `EXPLICIT_SEARCH_MAX_AGE_MS` is 12 hours (owner request). Tests and the DECISIONS.md entry updated.
- The recommended trips on the home page now say the round trip in words (`RouteWords`): the origin and "back from <airport>" from the stored item's new optional `returnFrom`; older stored lists and unstated offers read "return airport not stated".
- `flights.refresh-stale` re-lists stale rows after each batch and continues in the same run (one try per row per run) until none are left, the refresh budget is spent, or the 20-minute limit; the 6-hour schedule is unchanged.

### Connections to 3 stops, cheapest countries for Anywhere (2026-11-29)

- Up to 3 connections (`max_sector_stopovers: 3`, filtered again in core); sort price, stops, date. New pure `cheapestByCountry` and `src/search/country-prices.ts` (stored from the snapshot, live within 6 calls). `StagePage.countryPrices` is data only; the UI does not render it yet. See DECISIONS.md.

### Click beside the globe no longer selects a country (2026-11-29)

- Cause: MapLibre's globe still maps a pixel in the dark space round the sphere to a country (a click left of Europe selected Brazil). Fix: `pointOnSphere` (`globe-motion.ts`) gates the country click and hover handlers in `globe-stage.tsx` on the measured silhouette; camera, data and rendering loop untouched.
- Browser (Explore, 1440): before, 4 of 36 outside points selected BRA/RUS/CAN; after, 0, and a point over Ukraine still selects UKR. Tests: `globe-motion.test.ts` (3 new); tsc 0, eslint 0, vitest src/components/discovery 143 passed.

### Home seed job: Popular right now gets cards for every launch place (2026-11-29)

- New worker job `flights.seed-home` (`src/jobs/seed-home-flights.ts`): origins KSC and BUD, the 28 launch places, August 2027 (departures 2027-08-01 to 2027-08-31, 7 nights, 1 traveller, EUR), 6 places per Kiwi call, one call per origin per batch, one row per real pair through `storeRealPairs`. Runs once at worker start, then every `FLIGHT_REFRESH_EVERY_HOURS`, only with `FLIGHT_REFRESH_ENABLED` (the switch of `flights.refresh-stale`). Spends the refresh budget; one warning line when it is spent.
- Tests: `seed-home-flights.test.ts` (6), including the stored Popular loader returning more than 3 cards after a run.

### From field stays KSC,BUD (2026-11-29)

- Cause of the flip to Bratislava: `LandingMemory` read the old `voyagr.lastOrigins` from localStorage (an earlier search or default, here BTS) and re-opened the page with it a moment after the server drew KSC,BUD. It no longer reads the stored value; the field keeps KSC,BUD unless the visitor types or changes it. Tests: `landing-memory.test.tsx` (stored BTS does not replace KSC,BUD). The six recommendations-list tests already pass in the current tree.

## RUN TO 100% (checklist; tick only after a verified run)
- [x] Home: Popular right now before Recommended trips; Recommended cards use the same card design (d5f6372)
- [x] Destination page: stored flights from Košice and Budapest, honest empty state (3a368c9)
- [x] Seed job stores only trips with at most one stop per direction (2d07aa0)
- [x] Default departure Košice and Budapest for every visitor; route default Budapest (pending push with the test fix)
- [ ] From field keeps Košice and Budapest; no flip to BTS (agent running)
- [ ] Clicking a city keeps its airport; no flip back to Anywhere (agent running)
- [ ] Loading animation while flights are looked up, respects reduced motion (agent running)
- [ ] What to do for a city or region; exclude or hide destinations by region (agent running)
- [x] Best options rows: clear single-colour icons, more info
- [x] Return airport defaults to the departure airport; option to return elsewhere
- [x] Custom multi-leg trip: core validation, per-leg pricing, builder component (a969a01; builder not yet wired into the page)
- [ ] Popular right now shows more than two cards after the seed run (waiting on the seed run and the worker variables)
- [x] Explore best options: stored rows show first, live only adds (fix verified in unit tests)
- [ ] Production check: Explore, Popular right now, Anywhere, destination page on www.voyagrfind.com
- [ ] Final: typecheck, lint, all unit tests green; blocked items written in HANDOFF.md
