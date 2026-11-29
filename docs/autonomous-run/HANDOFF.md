# Handoff: production and local Kiwi prices (branch fix/prod-kiwi-prices)

Read this first. Branch `fix/prod-kiwi-prices` (from `510b0a7`, which is already on `main`). Commits
`788d4f1`, `dd6fc07`, `6c8ca6a`, `0feec60`. Nothing from this branch is pushed. Ask before any push to
`main`, and before any write to a production database.

## Causes, as far as the evidence goes

1. **Production tables "missing" while migrations say applied.** `scripts/migrate.mjs` records each
   applied file in `schema_migrations` in the database `DATABASE_URL` points at, and never checks that
   the tables exist. The app reads the same variable (`src/db/client.ts`) and no migration names a schema.
   So the two services are almost certainly pointed at different databases (or a database that was
   replaced when Postgres moved to `postgres-ssl:18`). I could not see Railway, so this is not proven.
   Fix in code: the runner now verifies every table any migration creates, prints the database,
   user, schema and search path (never the URL or host), and fails. The worker refuses to start when
   tables are missing. `/api/health` reports `database.schema` as `missing:[...]` and goes degraded.
2. **"kiwi answer not usable" on Railway.** Kiwi answers `"Something went wrong."` with zero
   itineraries over a healthy connection. Measured on this machine: three of four asks failed, one
   returned 15 itineraries. The schema accepts the valid answer (fixture test). Fix: one retry, through
   the same pacing and budget (`510b0a7`). Log lines now say what happened, for example
   `kiwi answer unusable: server said something went wrong (no itineraries) (attempt 2 of 2, giving up)`,
   and an MCP failure logs its HTTP status and the start of its message (`dd6fc07`).
3. **About one call a second in the worker.** The client paces calls at one per second per process.
   The background refresh spent the same daily budget as the web app (200 per process, in memory), so
   a refresh round drained it in minutes and every lookup then failed. Fix: the refresh has its own
   budget, `KIWI_REFRESH_DAILY_BUDGET` (default 60; 0 stops it), read through `src/lib/env.ts`
   (`0feec60`). `DISCOVERY_REFRESH_ENABLED` now defaults to false (`dd6fc07`).
4. **Explore takes 30 seconds on "Looking for trips".** Store queries and the stage loader had no
   deadline. Fix: store queries are bounded (`DB_QUERY_TIMEOUT_MS`, default 3000), the stage page has a
   4 s budget, and a page whose data is late says why: "Live prices did not load in time. Try again in
   a moment." or "No stored prices yet for these dates…" (`6c8ca6a`).
5. **Local: "(demo data)" prices and the database host that cannot be reached.** Locally, `LOCAL_MODE`
   or an unset or unreachable `DATABASE_URL` (outside production) now uses memory and shows
   "Local mode: no database, prices are fetched live and kept in memory." In production there is no
   silent fallback. The mock guards already block fixtures in production. "(demo data)" only shows
   for mock provenance.
6. **Home "Sharm El Sheikh from EUR 362".** Not proven. It can come from the mock discovery snapshot
   (labelled as demo data) or from the stored recommendations list. Check the label on the production
   page: a plain price with no "demo" label would be the stored list.

## Verified (real runs, this machine)

- Kiwi, direct call, VIE to AYT 12 to 19 Dec, 2 adults, EUR: 15 offers in 823 ms, 1 call. Earlier
  the same query failed 3 of 4 times, so retries are needed.
- Local app on port 3300 (dev server, current code):
  - VIE to AYT 12 to 19 Dec, first load: "Live prices did not load in time" after about 11 s. The
    search keeps running after the page gives up.
  - The same search, second and third loads: "51 trips match", prices from €358, about 7 s each
    in the browser.
  - VIE to Anywhere, no country: "Anywhere is a lot of places. Choose a country above…". No offers until a
    country is picked (by design).
- Unit tests on `0feec60`: 277 files, 3230 passed, 3 skipped. Typecheck and eslint pass.
- Full end-to-end suite at 4 workers: 298 passed, 1 failed, 1 skipped. The failure is
  "the trip summary on a phone": the 4 s page budget can fire under four workers, and the bar then
  does not render. It passes 3 of 3 alone. Not fixed; decide whether the e2e run needs a longer budget or
  the page should keep the last results.

## Not verified

- Railway itself: which database each service reaches, the variables, the deploy. None of it from here.
- `scripts/migrate.mjs` against a real database (checked with `node --check` only).
- Visual QA of the new honest messages at 390 and 1440 (not done).
- Kiwi's terms of use (unchecked; required before public launch).
- `.env.example`: agents are denied access to it, so it is not checked and not edited. Please check it.

## Steps for you (Railway, read-only first)

1. On the database the **web** service's `DATABASE_URL` reaches, run (names only, nothing is printed
   about the URL):
   - `SELECT current_database(), current_schema();`
   - `SELECT name FROM schema_migrations;`
   - `SELECT to_regclass('public.kiwi_offers');`
     Do the same for the **worker** and for the migration job. If the three answers differ, the services
     point at different databases: point them at the same one.
2. If `to_regclass` is null on the database the app uses, the schema has to be applied there. That
   writes to production, so ask first; then run `npm run db:migrate` with that database's `DATABASE_URL`.
3. Variables to set on web and worker (names and suggested values, no secrets):
   - `FLIGHT_PROVIDER=kiwi-mcp` (not a legacy value)
   - `DISCOVERY_REFRESH_ENABLED=false` (the default now; set it explicitly)
   - `KIWI_MCP_DAILY_BUDGET=200` (web lookups), `KIWI_REFRESH_DAILY_BUDGET=60` (worker refresh)
   - `DB_QUERY_TIMEOUT_MS=3000`
   - `LOCAL_MODE` must NOT be set in production.
4. `.env.example`: please make sure it lists these names with placeholders only, and has one
   `FLIGHT_PROVIDER` line.
5. Deploy: push to `main` only after you say yes.

## Local

- `npm run dev` on this machine uses memory when the database is unreachable, and says so on the page.
- `.env` on this machine: please remove or fix any duplicate or legacy `FLIGHT_PROVIDER` line (not read by
  the agents).

## Status 2026-11-29: real prices, airports, multi-place search, redesign (branch feat/real-prices-airports-explore, not pushed)

### Verified on the final head (b3e8461 and later)

- `npx tsc --noEmit`: exit 0. `npm run lint`: exit 0. `npx prettier --check src tests scripts docs`: all files formatted (owner files excluded).
- Unit tests: 297 files, 3369 passed, 3 skipped.
- Production build with `FLIGHT_PROVIDER=kiwi-mcp`: exit 0.
- Full end-to-end suite at 4 workers on the final code: 301 passed, 0 failed, 1 skipped.
- Real Kiwi and page checks (local): VIE to AYT rendered prices; VIE to Anywhere asks for a country; MLA search renders after the background search (1.5 s warm); best-options page 9 priced rows, 4.6 to 6.4 s cold; unknown airport code is a field error and makes no call; reviewer browser pass: best options first, unpriced rows greyed, blank To message, back and reload restore results.

### Not verified (exact steps for you)

1. **Railway database (N10 item 2).** The tables kiwi_offers, travel_watches and provider_requests are missing in production while migrations say applied. I could not read the web service's variables: the permission check blocked it, because the values include secrets. Please do this in Railway (names only, read-only): on the database the web service's DATABASE_URL reaches, run `SELECT current_database(), current_schema();`, `SELECT name FROM schema_migrations;`, `SELECT to_regclass('public.kiwi_offers');`. Compare the same for the worker. If `to_regclass` is null on the database the app uses, the schema must be applied there (this writes to production, so it needs your yes).
2. **Lighthouse (N10 item 3).** Not measured: the permission check blocked running the Lighthouse tool. To measure: run the production build, start it on a free port, and run `npx lighthouse <url> --form-factor=mobile --only-categories=performance`.
3. **Per-person price.** Two real Kiwi calls for VIE to LIS, 15 Dec to 20 Dec: cheapest €171 for one adult, €367 for two. That fits a total for all passengers, which is what the code assumes. Please confirm one quote on Kiwi's own site with two adults.
4. **Stays choice.** The front page no longer offers Hotels or Flights-plus-Hotels. The Stays link in the navigation still leads to it. Decide whether the front page should bring the choice back.
5. **Contact.** The footer has no contact address. Send me the address and I will add it.
6. **Cookie card below 1280 px.** It sits below the fold, after the footer, so a first-time visitor on a small screen has to scroll to see it. Nothing is tracked until Accept.
7. **Shared budget on Railway.** The Redis path of the window budget is tested with a fake store only. Check the `voyagr:budget:*` keys appear in Redis after a search.
8. **Background refresh of the month calendar.** Not built: months not stored are filled only when the calendar or the destination page is opened.

### Decisions made (details in DECISIONS.md)

- Below 640 px a priced globe chip shows only its price; the name appears on focus or tap. Priced chips are never hidden by the label layout.
- Below 1280 px the cookie card is in the page flow after the footer, not fixed to the screen.
- The Kiwi call shape for several origins is one call per origin with a comma list of destinations and one_for_city; a comma list of origins mixes airports within one trip.
- A bad airport code is a field error and makes no call.

### Railway steps (unchanged from 5d02000)

- FLIGHT_PROVIDER=kiwi-mcp on web and worker (not a legacy value).
- DISCOVERY_REFRESH_ENABLED=false until the budget is confirmed shared.
- KIWI_MCP_DAILY_BUDGET=200 (web), KIWI_REFRESH_DAILY_BUDGET=60 (worker), DB_QUERY_TIMEOUT_MS=3000.
- LOCAL_MODE must not be set in production.
- Deploy to main only after your yes. Nothing from this branch has been pushed.

## Blocked: Popular right now shows 2 cards on production (checked 2026-11-30)
- Exact state: Explore and the Malta destination page show stored flights (verified on production). Popular right now shows only Malta and Antalya in a browser.
- Cause so far: the home seed job (`flights.seed-home`) is scheduled at every worker start (log "home flight seed scheduled"), but no run has been logged since (no "budget" lines, no "home flight seed finished" line). The worker redeploys on every push, and each redeploy re-schedules the first run with a random delay of up to a tenth of the interval (36 minutes).
- Added in b9be983: a log line "home flight seed finished" with calls, stored, skipped, failedBatches and stopped. It has not appeared yet after the deploy.
- Not verified: whether the queue consumer on the worker processes the enqueued job at all (Redis or in-memory queue), and whether the one-transfer filter leaves any trips to store.
- Steps for the owner: in Railway, service sunny-charm, open Deployments and the Logs for the latest deployment and search for "home flight seed". If no "finished" line appears within 40 minutes of the last deploy, the job is not consumed. The worker needs REDIS_URL to point at the Redis service, with the same value as the web service (names only).
