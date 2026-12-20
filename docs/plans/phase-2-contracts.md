# Phase 2 contracts: what the pieces agree on

Written Dec 20, 2026, so Phase 2 (`Phase_dev.md` section 7) can be built in parallel. It says what each `/api/v1` read answers, where each screen lives, and who owns which files. The shapes themselves are in `CODE/src/features/whitehall/api/types.ts`; the API checks the same shapes with Zod.

## Conventions

- **A margin is Democratic minus Republican**, in points of **all** votes cast. Positive is a Democratic lead, and a positive swing is toward Democrats. This matches `pastResults.ts`.
- **Swing = later margin − earlier margin.**
- **Null means unknown.** It is never 0. Rows left out are counted and the count is shown.
- **`percent_reporting` is never used.** Share counted = votes in the newest snapshot at or before a moment, divided by the final count (certified where the state has certified, otherwise the locked count).
- **Test data never shows as real.** Rows with `isTestData` are left out unless `CIVICAPI_ACCEPT_TEST_DATA` is on, and then `meta.isMockData` is true.
- **Every answer** is `{ data, meta }` with sources and their times, an ETag and a public `Cache-Control`. Use `respondV1` and `envelope` from `backend/src/utils/v1-http.ts`.
- **A year with no replay or scorecard** answers 200 with `{ available: false, reason }`, and the screen shows the reason.

## The reads

All are under `/api/v1`, and `WHITEHALL_API_ENABLED` turns them off.

| Read | Answers | Type |
|---|---|---|
| `GET /elections` | Every election we hold a result for, with its geographies, status and source | `ElectionsData` |
| `GET /compare?from=2020-president&to=2024-president&geography=county&state=PA` | One row per place: both results, the swing, or why there is none. `state` is optional | `CompareData` |
| `GET /places/:id` | Every election for one state, county or district | `PlaceData` |
| `GET /replay/:year` | The night: frames, every race's count over time, calls, gaps | `ReplayData` |
| `GET /replay/:year/prices` | Hourly market prices per race | `ReplayPricesData` |
| `GET /replay/:year/races/:code` | One race: every snapshot, its counties, its prices | `ReplayRaceData` |
| `GET /replay/:year/count?office=senate&state=NH` | When each state, or each of a state's counties, reached 50%, 90% and 99% of its final count | `CountData` |
| `GET /scorecard/:year?cutoff=2026-11-03T23:00:00Z` | Each signal's score, coverage, misses and calibration | `ScorecardData` |

**Budget:** the replay screen loads in under 3 seconds on a phone, so `/replay/2026` stays under about 700 KB compressed and 750 ms at the 95th percentile once cached.

## Addresses

Built with `CODE/src/features/whitehall/paths.ts`. State that a link should keep is in the query string.

| Screen | Address | Query |
|---|---|---|
| The result (home) | `/` | the map's parameters |
| Map | `/map` | `state`, `district`, `counties`, `layer`, `lens`, and the rest of `useMonitorParams` |
| Replay and the count | `/replay` | `at` (epoch seconds), `race`, `lens`, `layer` |
| Compare | `/compare` | `from`, `to`, `geo`, `state`, `place`, `sort`, filters |
| Place profile | `/places`, `/places/:id` | `from`, `to` |
| Scorecard | `/scorecard` | `year`, `cutoff`, `race` |
| Race page | `/races`, `/races/:code` | `at` |
| Signals | `/signals` | as today |
| Election night, Wall | `/night`, `/night/wall` | as today |
| News | `/news` | as today |
| Simulator | `/simulator/midterms`, `/simulator` | as today |

**With `VITE_FEATURE_WAR_ROOM` on,** these open in Whitehall's shell and the pre-election monitor moves from `/` to `/monitor`. Every `/war-room/...` address redirects to its new one and keeps its query string. With it off, the site is as it was.

## Specs and owners

One owner per file. A piece that needs a change in another piece's file asks for it instead of making it.

| Spec | Piece | Owns |
|---|---|---|
| `specs/001-past-results/` | #137, and `/elections`, `/compare`, `/places` from #138 | `backend/prisma/`, `backend/package.json`, `backend/src/features/history/`, `backend/src/routes/history-v1.routes.ts`, its importer script |
| `specs/002-replay-api/` | `/replay` and `/scorecard` from #138 | `backend/src/features/replay/`, `backend/src/routes/replay-v1.routes.ts`, the rehearsal seed script |
| `specs/003-whitehall-shell/` | The shell, redirects, and moving the War Room's screens in | `CODE/src/App.tsx`, `CODE/src/pages/`, `CODE/src/features/whitehall/shell/`, `whitehall.css`, `theme.ts`, `CODE/src/features/war-room/` (except `map/`), `e2e/` |
| `specs/004-whitehall-map/` | F-17 | `CODE/src/features/whitehall/map/`, `screens/MapScreen.tsx`, `CODE/src/features/election-monitor/map/`, `CODE/src/features/war-room/map/` |
| `specs/005-swing-explorer/` | F-11 and the place profile | `CODE/src/features/whitehall/compare/`, `screens/CompareScreen.tsx`, `screens/PlaceScreen.tsx` |
| `specs/006-signal-scorecard/` | F-12 | `CODE/src/features/whitehall/scorecard/`, `screens/ScorecardScreen.tsx` |
| `specs/007-certification-updates/` | F-13 | `admin-dashboard/`, the certification code and results-finals code in `backend/`, `backend/src/config/env.ts` |
| `specs/008-election-night-replay/` | F-10 and F-16 | `CODE/src/features/whitehall/replay/`, `screens/ReplayScreen.tsx` |
| `specs/009-home/` | Home and post-election mode (#191), and the election-night screen that takes the old home's live panels | `CODE/src/features/whitehall/home/`, `screens/HomeScreen.tsx`, `CODE/src/features/war-room/{command,night,wall}/`. Starts after 003 and 004 merge |
| `specs/010-race-page/` | The race list and the race page, with the old dossier's panels | `CODE/src/features/whitehall/race/`, `screens/RaceScreen.tsx`, `CODE/src/features/war-room/{dossier,results}/`. Starts after 003 and 004 merge |

`api/types.ts`, `api/client.ts`, `paths.ts`, `format.ts` and `ui/parts.tsx` are shared. They change only on `phase-two`.
