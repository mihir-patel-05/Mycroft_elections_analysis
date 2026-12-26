# Mycroft development phases (Option B, Whitehall first)

Written Dec 3, 2026. Updated Dec 19, 2026: the War Room dashboard merges into Whitehall (section 4.4). **Updated Dec 20, 2026: for about two months Mycroft is mainly for one user, so Phase 1 is now a cheap version (section 6) and the public release moves from Jan 15 to Feb 26, 2027. Phase 2 goes first and ends on Wednesday, Dec 23, with a working Whitehall to test (section 7).** **Updated Dec 21, 2026: Phase 2 was merged and deployed on Dec 20 (sections 3 and 7.5). Forecasting 2028 is now part of Whitehall; its stages are Phase 2C, in `Phase_2C.md` (section 10.1).** This file breaks the build of Mycroft into phases using the accepted tech stack, **Option B: TypeScript product, Python models** (`docs/plans/mycroft-tech-stack-options.md`).

**How this file fits with the others**

| File | What it holds |
|---|---|
| `PLAN.md` section 0 | The decisions, the feature list (F-nn) and its order. **If this file and PLAN.md §0 disagree, PLAN.md wins** until one of them is updated |
| `docs/plans/mycroft-tech-stack-options.md` | Why Option B, and what each tool is, with pros and cons. Read it when a tool here is new to you |
| **This file** | The phases: what to build in what order, which Option B pieces each phase adds, and how you know a phase is done |

The dates were reset on Dec 20, 2026 and match PLAN.md §0.4 and §0.5. Dates marked *(proposed)* can still move.

---

## Contents

1. [How to read this](#1-how-to-read-this)
2. [The phases at a glance](#2-the-phases-at-a-glance)
3. [Where we are on Dec 21](#3-where-we-are-on-dec-21)
4. [Rules for every phase](#4-rules-for-every-phase)
5. [Phase 0: Capture and watch](#5-phase-0-capture-and-watch)
6. [Phase 1: Run it cheaply for one user](#6-phase-1-run-it-cheaply-for-one-user)
7. [Phase 2: A working Whitehall to test](#7-phase-2-a-working-whitehall-to-test)
8. [Phase 3: Whitehall's public release](#8-phase-3-whitehalls-public-release)
9. [Phase 4: The Python model layer](#9-phase-4-the-python-model-layer)
10. [Phase 5: Whitehall after the release](#10-phase-5-whitehall-after-the-release)
    - [Phase 2C: the 2028 forecast](#101-phase-2c-the-2028-forecast-beside-phase-5)
11. [Phase 6: The Mycroft suite](#11-phase-6-the-mycroft-suite)
12. [What blocks what](#12-what-blocks-what)
13. [Rough monthly cost by phase](#13-rough-monthly-cost-by-phase)
14. [Decisions needed, and by when](#14-decisions-needed-and-by-when)
15. [Risks across the phases](#15-risks-across-the-phases)
16. [Words used in this file](#16-words-used-in-this-file)

---

## 1. How to read this

- **A phase** is a block of weeks with one goal and a **"done when"** test. You move on when the test passes, not when the calendar says so.
- **There are two kinds of work:**
  - **Platform work** is the plumbing: services, the database, monitoring, the domain. Most of Option B is platform work.
  - **Feature work** is what users see: Whitehall's screens, listed as F-nn in PLAN.md §0.4.

  Phase 2, the features, goes first, so there's a working Whitehall to test by Dec 23. The platform work in Phases 0 and 1 follows it.
- **The numbers are names, not the order.** Phase 2 runs before most of Phases 0 and 1. The numbers stay as they were so that older notes still make sense.
- **Nothing is rewritten.** Each phase leaves the site working, and every step can be undone. Option B grows out of today's code. It doesn't replace it.
- **Whitehall first.** Phases 0 to 5 are Whitehall only. The rest of the suite (Markets, legAI, Money, Referee, Simulator, shared accounts, the public API, the hub) waits for Phase 6.
- **IDs.** F-nn is a feature in PLAN.md §0.4, and `#nnn` is a GitHub issue. H2, M4 and similar codes are findings in `docs/reviews/SECURITY_REVIEW.md`.

---

## 2. The phases at a glance

| Phase | Name | Dates | Goal | Option B pieces it adds | Features |
|---|---|---|---|---|---|
| **0** | Capture and watch | Dec 24 to Jan 1 *(proposed)*; the constitution and security fixes by Dec 21 | Start storing the data we can never get back, and see errors and outages | Tick and archive tables in plain Postgres; Sentry, cookieless analytics, uptime checks | F-20, F-50, F-04 |
| **1** | Run it cheaply for one user | Jan 4 to Jan 15 *(proposed)* | Stop paying for the legacy project | Cache headers, and Google sign-in before Whitehall opens (section 6.4a). The service split, Redis and the database move wait (section 6.7) | None directly |
| **2** | A working Whitehall to test | **Dec 20 to Dec 23, first** | One working app to test on the 2020, 2024 and 2026 elections | None. It uses the TypeScript stack | F-13, #137, #138, F-17, F-10, F-16, F-11, F-12, #191, the War Room merge (section 4.4) |
| **3** | Whitehall's public release | Feb 8 to Feb 26, 2027 *(proposed)* | Ship Whitehall to the public | The service split with Redis, so `api` can run 2 copies; nightly CSV and Parquet exports; Cloudflare in front of the domain | F-15, F-03, F-07, F-05, F-09 |
| **4** | The Python model layer | Mar 1 to Apr 9, 2027 *(proposed)* | Add Python for statistics and ship the first model | The `models/` folder, `model_runs`, the TypeScript–Python contract | F-60, F-14 |
| **5** | Whitehall after the release | Mid-April to July 2027 *(proposed)* | Work through Whitehall's backlog | Share images, PostGIS shapes, PMTiles, more Python models | #198, #177, #162, #179, the 2028 map, finishing the War Room merge, and more |
| **2C** | The 2028 forecast | Mid-April 2027 to November 2028, in stages *(proposed)*; beside Phase 5 | Forecast 2028 in the open, and be scored before it | More Python models on Phase 4's layer. No new tools | F-80 to F-99 (`Phase_2C.md`, section 10.1) |
| **6** | The Mycroft suite | After Whitehall ships (no date yet) | Turn Whitehall's platform into a suite | Better Auth, API keys, OpenAPI, the Astro hub, the MCP server, DuckDB ask the data | F-01, F-02, F-06, then the other apps |

**How these numbers match PLAN.md §0.5.** PLAN.md numbers only the tech stack work. Here, Phase 0 and Phase 1 match PLAN.md's Phases 0 and 1, and PLAN.md's "Before the public release" row is part of Phase 3 here. PLAN.md's Phase 2 (Python) is **Phase 4 here**. PLAN.md's "Later, for Whitehall" is Phase 5, and "Deferred with the suite" is Phase 6. Phases 2 and 3 here are the feature rows of PLAN.md §0.4.

```mermaid
gantt
    title Mycroft build phases (Option B, Whitehall first)
    dateFormat YYYY-MM-DD
    axisFormat %b %d
    section 2 Working Whitehall
    Switch on, fix feeds, past results :p2a, 2026-12-20, 2d
    Shell, War Room screens, map       :p2b, 2026-12-20, 2d
    Replay, count, swing, scorecard    :p2c, 2026-12-22, 1d
    Home, race page, full test         :p2d, 2026-12-23, 1d
    Ready to test                      :milestone, m2, 2026-12-23, 0d
    section 0 Capture
    Constitution and security fixes    :p0c, 2026-12-20, 2d
    F-20 ticks and F-50 archive        :p0a, 2026-12-24, 6d
    F-04 monitoring                    :p0b, 2026-12-28, 5d
    section 1 Cheap platform
    Cache headers                      :p1a, 2027-01-04, 2d
    Copy legacy data, then retire it   :p1b, 2027-01-06, 10d
    section Your testing
    Use it, list what to change        :t1, 2026-12-24, 44d
    section 3 Release
    Split services, 2 api copies       :p3e, 2027-02-08, 5d
    Exports, F-15, F-03, F-07, F-05    :p3a, 2027-02-15, 5d
    F-09 release work and Cloudflare   :p3b, 2027-02-17, 5d
    Freeze and QA                      :p3c, 2027-02-22, 4d
    Release                            :milestone, m3, 2027-02-26, 0d
    section 4 Python
    models folder and contract        :p4a, 2027-03-01, 7d
    F-60 seat simulation              :p4b, 2027-03-08, 33d
    F-14 special elections            :p4c, 2027-03-08, 21d
    section 5 Later
    Whitehall backlog                 :p5, 2027-04-12, 100d
    Finish War Room merge, rename     :p5b, 2027-04-12, 30d
```

---

## 3. Where we are on Dec 21

**Phase 2 is built, merged and live** (section 7.5), two days ahead of Dec 23. What's left of it is checking the live site against section 7.4 and the owner steps in section 7.5. Phase 0 starts Dec 24. The last code merged was #218 (Dec 20).

**Done**

- **Option B accepted** (Nov 26), scoped to Whitehall (PLAN.md §0.2).
- **The Railway "Mycroft" project** runs `web` (Whitehall) and one `api`, both deploying from `Mycroft_post_election_branch`. It also has `Postgres` and `polling` (both Postgres 18, each on a 5 GB volume), `db-backup` (nightly) and `db-restore`, and the `db-backups` bucket.
- **The CI merge gate** (#209, Nov 30). Types, migrations on empty databases, a schema drift check, every test, the web build, browser smoke tests in `e2e/`, Docker images, the backup restore check and secret scans all report as one check, **CI passed**.
- **The Whitehall prototype** (`docs/prototypes/whitehall/`) designs every release screen.
- **The Nov 3 record is in Mycroft** (task 0.3, checked Dec 20). The #136 lock is there too, except for certifications, which aren't recorded in either database:
  - Mycroft was restored from the legacy Nov 14 backup. On Nov 15, the row counts of all 51 tables matched that backup.
  - Election night has the same counts in both databases: 9,812 result snapshots, 36,342 candidate votes, 405 race calls and 6,403 market prices.
  - Both APIs give the same totals, county results, calls and final status for all 470 races.
- **Phase 2 is live** (Dec 20). `phase-two` was merged into `Mycroft_post_election_branch` (#214, then #218 with the tariff map's green scale), and `web`, `api` and `admin` all deployed that commit (`4b28077e`). Whitehall is the home page at `/`, and `/war-room` still opens.
- **`admin` is deployed to Mycroft** (Dec 20).
- **Past results are on Mycroft's database** (checked Dec 21). The live compare API gives all 3,142 counties for President 2020 to 2024, and 235 House districts compared for 2024 to 2026 (181 redrawn, 19 not two-sided), the same as on the branch.
- **Polls update again** (checked Dec 21). VoteHub's new address is live, and the national polls were fetched on Dec 21.
- **The finals job runs to Jan 31, 2027 by default** (`CIVICAPI_FINALS_UNTIL` in `backend/src/config/env.ts`), unless `api` sets its own value. That wasn't checked.
- **Two settings fixed on Mycroft's `api`** (Dec 20). The results API was returning 404 because no results provider was enabled. civicAPI's source documents were going to temporary disk because the bucket settings were blank. Results now load, and documents go to the `db-backups` bucket.

**Not done**

- **The live site hasn't been checked against section 7.4.** It was checked on the branch, against a local copy of the database.
- **The fuel price sync failed** after `api` restarted on Dec 19 and 20. EIA was refusing requests that weekend: a check on Dec 20 got "403 Access Denied" from EIA's API and from www.eia.gov, while the Dec 15 run had worked. The sync now logs the reason, and a restart no longer refetches prices that were loaded in the past six days. Still to confirm: the scheduled run on Tuesday, Dec 22 at 9:20 AM ET.
- **F-20 and F-50 aren't on the branch.** No `market_ticks` or `signal_archive` migration exists yet.
- **F-20 would record nothing today.** All 929 Kalshi markets we track have settled, and the live feed finds 0 open markets. Someone has to choose which 2027 and 2028 markets to follow first (section 14, decision 3).
- **No certification is recorded (F-13).** The certification, deadline and ranked-choice tables were empty in both databases on Dec 20. `admin` is now deployed, so the states' deadlines and certifications can be entered there. Whether Cloudflare Access is in front of `admin` wasn't checked.
- **The Spec Kit constitution is filled in** (version 1.0.0, Dec 20), but its rules marked (proposed) still need the owner's confirmation.
- **CI passed may not be required yet.** It has to be made a required check in the branch protection rule on GitHub. This still wasn't checked on Dec 21.
- **No monitoring (F-04):** no error tracking, analytics or uptime check.
- **Security fixes are waiting to merge:** pull request #210 patches dependency advisories. Its branch, `claude/mycroft-security-fixes` (Dec 17), still isn't in `Mycroft_post_election_branch` on Dec 21.
- **Security finding M5 is open:** the researcher login has no lockout. M4 (the anonymous Gemini chat, an open LLM proxy) is fixed: the chat was removed on Dec 21 (branch `phase0/remove-gemini-chat`, task 0.7).
- **The legacy project still runs,** and still holds data Mycroft doesn't have (section 6.4). A `legacy-archive` Postgres service (Postgres 18, 5 GB volume) was added to the Mycroft project on Dec 20. What it holds isn't written down yet.

**Today's architecture.** Everything on the server runs inside one Node process: the API, ten scheduled jobs, the Kalshi socket, the live price stream and the results ingestor. This is security findings H2 and M9, and it's why `api` can't run a second copy.

```mermaid
flowchart LR
    U["Browsers"] --> WEB["web<br/>Whitehall, React + Vite"]
    U --> API
    subgraph API["api: one Node process"]
        R["/api/v1 routes"]
        S["SSE price stream"]
        J["10 node-cron jobs<br/>FEC, FRED, polls, news,<br/>settlements and more"]
        K["Kalshi WebSocket"]
        I["civicAPI results ingest"]
    end
    API --> PG[("Postgres 18<br/>main database")]
    API --> PO[("polling<br/>Postgres 18")]
    BK["db-backup<br/>nightly"] --> B[("db-backups<br/>bucket")]
    PG -.-> BK
```

---

## 4. Rules for every phase

### 4.1 How one feature moves from idea to production

Every feature follows the same path. The Spec Kit steps turn an idea into a spec, a plan and a task list before any code is written (PLAN.md §0.6).

```mermaid
flowchart LR
    A["/speckit-specify<br/>what and why"] --> B["/speckit-clarify<br/>open questions"]
    B --> C["/speckit-plan<br/>how, with a<br/>constitution check"]
    C --> D["/speckit-tasks<br/>and /speckit-analyze"]
    D --> E["/speckit-implement<br/>on a branch"]
    E --> F["Pull request into<br/>Mycroft_post_election_branch"]
    F --> G{"CI passed?"}
    G -->|"no"| E
    G -->|"yes"| H["Merge"]
    H --> I["Railway deploys<br/>production"]
```

### 4.2 Standing rules

- **CI passed must be green** before merging (PLAN.md §7).
- **Never edit or delete a migration** that is already on the branch. Add a new one.
- **Feature flags** gate every new screen. `VITE_*` flags need an `ARG` line in `CODE/Dockerfile`.
- **No secrets in frontend bundles.** Keys live in Railway service variables.
- **Deploy only to the Railway "Mycroft" project.** The legacy projects get nothing new.
- **The TypeScript–Python rules** (tech stack review §8.3) apply from Phase 4:
  1. Prisma migrations are the only thing that changes the schema.
  2. Python writes only to `model_*` tables.
  3. Shared data shapes are generated from Zod, not copied by hand.
  4. Python never serves users. The TypeScript API serves the results.
  5. A contract test in CI checks that both sides agree.

### 4.3 What is never cut, and what goes first

From PLAN.md §0.4:

- **Never cut from the release:**
  - F-20 and F-50 (data we can't recover)
  - the locked record
  - the replay (F-10)
  - the swing map and table (F-11)
- **If the release runs late, cut in this order:**
  1. Comparison mode (#147) and the 2028 map (#148)
  2. *(proposed)* the DOI in F-07 and the margin-shift view in F-16
  3. The scorecard's calibration chart
  4. The swing scatter
- **If Dec 23 gets tight,** use items 2 to 4 of the same list, then add what was cut in the days after. The map, past results, the replay, and the swing map and table are never cut.

### 4.4 The War Room dashboard merges into Whitehall

**Decided Dec 19.** The War Room dashboard, the pre-election app at `/war-room/*` (`CODE/src/features/war-room/`), merges into Whitehall. Whitehall ships as one app, with one shell, one look and one address. The War Room doesn't carry on as a separate dashboard beside it.

- **One app.** Whitehall's new screens (the prototype in `docs/prototypes/whitehall/`) and the War Room's screens share one React app and one tab strip. Whitehall's shell and tokens (`docs/prototypes/whitehall/source/whitehall.css`) replace the War Room's rail, amber accent and IBM Plex type.
- **Moved, not rebuilt.** Each War Room screen moves over with its data hooks, panels and tests, then takes Whitehall's look. This follows section 1: nothing is rewritten.
- **Old links keep working.** Each `/war-room/...` path redirects to its Whitehall screen and keeps its query string, which already follows the monitor's URL contract.
- **Still Whitehall only.** Screens that belong to a later Mycroft app (markets, outside money, the simulator) move over as they are, with no new work, and go to their own app in Phase 6.

**Where each War Room screen goes** *(proposed)*

| War Room screen (rail item) | Path today | Where it goes in Whitehall | Phase |
|---|---|---|---|
| Command (CMD) | `/war-room` | The result, Whitehall's home. Its live panels (the seat tally by market leader, the watchlist, movers, the macro ticker, the intel feed) move to the election-night screen | 2 |
| Map (MAP, PAST) | `/war-room/map` | The Whitehall map (F-17). The intel panel's Brief, Demographics, Economy, Cost of living and News tabs become panes on the place profile | 2 |
| Race dossier (RACES) | `/war-room/race/:code` | The race page. The dossier's panels (candidates, market, money, profile, race log, terrain) become its panes | 2 |
| Election night (NIGHT) and Wall (WALL) | `/war-room/night`, `/war-room/wall` | Whitehall's election-night screen, with Wall as its full-screen layout. It shares its parts with the replay (F-10), which shows Nov 3. Its first live use is the 2027 specials (F-14) | 2; used live in 4 |
| Signals (MKTS, MONEY, ECON) | `/war-room/signals` | A Signals tab beside the scorecard (F-12): live prices, outside spending and the economy. Moves as it is | 2 |
| Simulator (SIM) | `/war-room/sim`, `/war-room/sim/ec` | Moves as it is, behind its flag, until the Simulator app (Phase 6) | 2 |
| News (NEWS) | `/war-room/news` | Moves as it is, behind `VITE_FEATURE_NEWS` | 2 |
| Early vote (EARLY) | `/war-room/early-vote`, and the map's Early vote tab | Hidden in post-election mode (#191). Comes back before the next general election | 5 or later |

**The merge, by phase**

1. **Phase 2:** build Whitehall's new screens in the War Room's app, reusing its map, data hooks and panels. Don't start a second app or copy a War Room component. Whitehall's shell replaces the War Room rail. Every screen in the table opens from Whitehall's tab strip or find box, and the `/war-room/...` redirects go live. A screen that isn't redrawn yet keeps its layout but uses Whitehall's tokens, so both themes look like one app.
2. **Phase 3, as part of F-09:** fix what your testing turns up, and check every screen and redirect again before the release.
3. **Phase 5:** redraw the screens that moved over as they were, delete the War Room shell and its styles, then rename the `war-room` code (section 10).

**If Dec 23 gets tight,** Signals, the simulator and News stay at `/war-room/...` behind `VITE_FEATURE_WAR_ROOM` for a few more days. They still work there. The shell, the home, the map, the race page and the election-night screen still move by Dec 23.

---

## 5. Phase 0: Capture and watch

**Dates:** Dec 24 to Jan 1 *(proposed)*, after Phase 2. Tasks 0.1 and 0.2 come first, by Dec 21, because Phase 2 needs them.

**Goal:** Start storing what can't be backfilled, and make sure we find out when something breaks.

**Why it comes first.** Prices and ratings change every day. If we don't store today's values today, they're gone. The 2026 markets have all settled, so nothing is being lost on those now. The next losses start when 2027 special-election and 2028 markets begin trading. Monitoring comes next because every later phase changes the running system, and we need to see when a change breaks something.

### 5.1 Tasks

| # | Task | Notes | Target |
|---|---|---|---|
| 0.1 | Fill in the constitution with `/speckit-constitution` | From `mycroft-spec-inputs/01-constitution.md` on your computer. Every later spec checks against it | Dec 21 |
| 0.2 | Make **CI passed** a required check | GitHub → Settings → Branches → the rule for `Mycroft_post_election_branch`. Merge the security fixes (pull request #210) too | Dec 21 |
| 0.3 | ~~Confirm the Nov 3 record and the #136 lock are in Mycroft's `Postgres`~~ | **Done Dec 20** (section 3). F-10 is unblocked | Done |
| 0.4 | **F-20: store every Kalshi price change** (#178, storage only) | A new `market_ticks` table, written by the existing Kalshi socket in `api`. No screens yet. First widen the list of markets the feed follows to 2027 specials and 2028, or the table stays empty | Dec 29 |
| 0.5 | **F-50: daily signal archive** (#175, capture only) | A new `signal_archive` table, one row per race, signal and day. Start with signals we already store (Kalshi prices, poll averages). Add each ratings source once its terms are checked | Dec 29 |
| 0.6 | **F-04: monitoring** (#193) | Sentry in `api` and `web` with release tags; cookieless analytics (Umami or Plausible) with query strings dropped; an uptime check on the site and `/api/health/ready`; a stale-data alert when ticks or the archive stop arriving. Free tiers are enough for one user | Jan 1 |
| 0.7 | ~~Decide on the Gemini chat (M4)~~ | **Removed Dec 21** (branch `phase0/remove-gemini-chat`): the `/api/chat` endpoint, its controller, `GEMINI_API_KEY`, the `@google/generative-ai` package and the chat button. Delete `GEMINI_API_KEY` from Railway if it's set | Done |

### 5.2 Design tip: make the new tables ready for TimescaleDB

The TimescaleDB move now waits (section 6.7), but build these tables so it stays easy. When it happens, `market_ticks` and `signal_archive` become **hypertables**: TimescaleDB tables that are split by time automatically (section 16). Converting a plain table is one SQL call, as long as you build the table the right way now:

- **Every primary key and unique key must include the time column.** For example, key `market_ticks` on `(market_ticker, ts, seq)`, not on an `id` alone.
- **Only add rows, never update them.** A price change or a day's rating is a new row.
- **Index by what you read:** `(market_ticker, ts)` and `(race_id, day)`.
- **Leave out monthly partitions.** A plain table is enough until TimescaleDB does the splitting.

### 5.3 What changes on Railway

Nothing new on Railway. Two tables, plus outside services for errors, analytics and uptime.

### 5.4 Done when

- [ ] The feed follows at least one open market, and new rows land in `market_ticks` within a minute of a Kalshi price change, and one `signal_archive` row per race and signal appears every day.
- [ ] A thrown test error shows up in Sentry. A test visit shows up in analytics with no query string. Stopping `api` sends an alert.
- [ ] The stale-data alert fires when ticks stop for longer than its threshold.
- [ ] The constitution is filled in, and CI passed is required.

---

## 6. Phase 1: Run it cheaply for one user

**Dates:** Jan 4 to Jan 15 *(proposed)*.

**Goal:** Keep Whitehall running on the services we already pay for, and stop paying for the legacy project. Phase 2 comes first (section 7).

**Why it changed (Dec 20).** The first version of this phase was built for many visitors: several services, Redis, two copies of `api` and a new database. For about two months Mycroft is mainly for one user, and one `api` process handles that easily. The full design isn't dropped. It's in section 6.7, with the point at which each piece becomes worth adding.

### 6.1 What stays, and what waits

| Keep now | How | Added monthly cost |
|---|---|---|
| Price ticks (F-20) and the signal archive (F-50) | Plain Postgres tables, written by `api` | About $0 |
| Scheduled jobs, live prices, results ingest | Stay inside the one `api` process | $0 |
| Errors, uptime and stale-data alerts (F-04) | Free tiers | $0 |
| `staging` | Created for a risky change, then deleted | Pennies per use |

| Waits | Add it when |
|---|---|
| A second `api` copy, Redis, a separate `market-feed` | Before the public release (Phase 3) |
| The `workers` queue | A job slows the site down |
| TimescaleDB | The database passes about 3 GB of its 5 GB volume |
| PostGIS and pgvector | A feature needs them (Phases 5 and 6) |
| Nightly CSV and Parquet exports | The public `/data` page needs them (Phase 3). The database is already backed up every night |

**What we accept in return:**

- Each deploy interrupts live prices and tick capture for a short time.
- Heavy overnight jobs, such as the FEC sync, share one process with the site (findings H2 and M9 stay open until Phase 3).
- `api` must stay at **exactly one copy**. Two copies would open two Kalshi sockets and run every job twice.

### 6.2 Step 1.1: `staging`, only when needed

- Don't keep a second environment running. An always-on copy costs about as much as production.
- Create it for a risky change (the service split, a database move, the release QA), then delete it.
- CI already applies every migration to empty databases and runs the browser smoke tests, so everyday changes don't need `staging`.

### 6.3 Step 1.2: cache headers on every public GET (Jan 4 to 5)

Many routes already send one. Add it to the rest.

- **Public reads** get a `Cache-Control` header, for example `public, max-age=60, s-maxage=300, stale-while-revalidate=600`.
- **Private or per-user responses** get `no-store`.
- **Why:** this is what lets Cloudflare (Phase 3) answer most requests without touching `api`.

### 6.4 Step 1.3: retire the legacy project (Jan 6 to 15)

The legacy project, `attractive-victory`, costs about $6 a month and repeats the work Mycroft does. It can't go yet, because it has the only known copy of some data.

1. **Copy what Mycroft is missing:**
   - 1,359 hourly market prices, from the days between the Nov 14 restore and the Nov 17 backups
   - the raw civicAPI documents under `raw/` in the legacy bucket
   - the in-between vote counts only the legacy database caught. It has 114 more result snapshots, and the final totals already match
2. **Compare the polls databases** (`Polling_data` and `polling`). The Dec 20 check covered only the main database.
3. **Keep one last legacy backup** outside the legacy project.
4. **Stop the legacy services** for a week and check that nothing on Mycroft changes.
5. **Delete the project.** This can't be undone, so it needs an explicit yes at the time.

### 6.4a Step 1.4: Google sign-in (Jan 4 to 15)

Decided Dec 20 (PLAN.md §0.2): visitors sign in with Google before Whitehall opens, instead of going straight to it. **Built Dec 21 and switched off** (`specs/015-google-sign-in/`): it does nothing until the owner creates the OAuth client and sets `ACCOUNTS_ENABLED` and `GOOGLE_CLIENT_ID` on `api`, and `VITE_FEATURE_ACCOUNTS` and `VITE_GOOGLE_CLIENT_ID` on `web` (the spec's `plan.md`, "Owner steps").

- **The flow** is PLAN.md section 4.12's: Google's "Sign in with Google" button, the ID token checked on the server (audience, issuer, `email_verified`), the user found or created by Google's `sub`, and our own session token back. We store only `sub`, email and name: no passwords, no profile photo, no Google tokens.
- **Also:** sign-out, a session that ends after a set time, and a signed-out visitor sent to the sign-in page and then back to the address they asked for.
- **Its own spec,** `specs/015-google-sign-in/`. It proposes, for the owner to confirm:
  - open without signing in: the sign-in page, the trust pages and `/data` once they exist, the researcher pages, the health checks and the whole public API. Only the web app is gated
  - sessions last 30 days from sign-in
  - the researcher and admin logins stay separate (section 4.12 says yes)
  - the session is an `HttpOnly` cookie (partitioned while `web` and `api` are on different `*.up.railway.app` hosts), not a token in web storage
- **Owner steps:** create the Google OAuth client and set the four variables (the spec's `plan.md`).
- **Not in it:** API keys and accounts shared across Mycroft's apps (F-01's other parts), which stay deferred with the suite.

### 6.4b Phase 1B: national polls from VoteHub (Jan 4 to 15, proposed)

Proposed Dec 21; only the plan is written. The full plan is `docs/plans/phase-1b-national-polls.md`.

- **What it adds:** the national polls VoteHub publishes (presidential approval, favorability, the generic ballot and the 2028 primaries) stored by the existing poll sync, fed into the daily signal archive (F-50), with approval and favorability shown on Whitehall's home page.
- **What it costs:** no new service. It uses the `polling` database and the one `api` process.
- **Not in it:** governor polls and a 2028 primary screen (#172).
- **Before work starts:** a feature ID in PLAN.md §0.4 and its own spec through Spec Kit.

### 6.5 Architecture at the end of Phase 1

```mermaid
flowchart LR
    U["You"] --> WEB["web<br/>Whitehall"]
    U --> API
    EXT["Kalshi, civicAPI,<br/>FEC, FRED, polls"] --> API
    subgraph API["api: one process, exactly 1 copy"]
        R["/api/v1 routes<br/>and live prices"]
        J["Scheduled jobs,<br/>results ingest"]
        K["Kalshi socket,<br/>writes ticks"]
    end
    API --> PG[("Postgres 18<br/>main database")]
    API --> PO[("polling<br/>Postgres 18")]
    PG -.->|"nightly dump"| BK["db-backup"] --> BB[("db-backups bucket")]
    API -->|"source documents"| BB
    MON["Sentry, analytics,<br/>uptime checks"] -.-> API
```

### 6.6 Done when

- [ ] Every public GET sends a `Cache-Control` header.
- [ ] Mycroft holds the legacy prices and raw documents, and the legacy project is stopped.
- [ ] The Railway usage page shows Mycroft at about $10 a month or less.
- [ ] A signed-out visitor sees the Google sign-in page, not Whitehall, and signing in opens the address they asked for (section 6.4a).

### 6.7 Scaling up later

These are the pieces of the original Phase 1. Each can be added on its own, and each can be undone.

#### Split `backend/` into services (Phase 3, before the public release)

**Why then.** With everything in one process, `api` can't run a second copy (findings H2 and M9). The public release needs `api` to scale. Rehearse on a temporary `staging`.

**Same code, several entry points.** Each Railway service runs the same `backend/` code with a different start command. Nothing is rewritten.

| Railway service | Start file *(proposed)* | Copies | What it does |
|---|---|---|---|
| `api` | `src/server.ts` (with the scheduler and feeds taken out) | **2 or more** | `/api/v1`, health checks, the SSE price stream |
| `market-feed` | `src/workers/market-feed.ts` | **Exactly 1** | Holds the one Kalshi socket. Writes `market_ticks` and hourly `market_snapshots`, and publishes each price to Redis |
| `results-ingestor` | `src/workers/results-ingestor.ts` | **Exactly 1**, only on election nights (including specials) | Polls civicAPI and writes append-only results snapshots |
| `workers` | `src/workers/queue.ts` | 1 | pg-boss jobs (a job queue stored in Postgres) for slow work the API shouldn't do. It starts small: export builds, alert emails |
| `cron-*` | `src/jobs/<name>.ts`, one Railway cron service each | Runs and exits | Today's ten scheduled jobs, plus the F-50 archive and the nightly export |

**Order of the moves** (one PR each, each one reversible):

1. **Move the cron jobs out** one at a time: FEC, Schedule E, ideology, FRED, fuel, trade, Kalshi settlements, ballot, polls and news.
   - Railway cron schedules are in **UTC**. Today's jobs use New York time, so convert each schedule, and remember that daylight saving time shifts New York time by an hour against UTC.
   - The "run after boot" timers go away. Use Railway's manual run button instead.
   - If Whitehall doesn't show a job's data, pause the job instead of moving it. Decide job by job.
2. **Add Redis, then move the Kalshi socket into `market-feed`.**
   - `market-feed` publishes each price to a Redis channel. Every `api` copy subscribes to it and forwards prices to its SSE clients.
   - Move the rate limiter's counters into Redis too. Otherwise each `api` copy counts on its own, and the limit doubles with two copies.
3. **Move the civicAPI ingest into `results-ingestor`.** It stays switched off between election nights.
4. **Run `api` with 2 copies.**

```mermaid
flowchart LR
    subgraph Before["Before: one process"]
        ONE["api<br/>routes + SSE + 10 jobs +<br/>Kalshi socket + results ingest"]
    end
    subgraph After["After: same code, five kinds of service"]
        A1["api copy 1"]
        A2["api copy 2"]
        MF["market-feed<br/>exactly 1"]
        RI["results-ingestor<br/>exactly 1, election nights"]
        WK["workers<br/>pg-boss queue"]
        CR["cron-* jobs<br/>run and exit"]
    end
    Before -->|"split, one PR per move"| After
    MF -->|"publish prices"| RD[("Redis")]
    RD -->|"subscribe"| A1
    RD -->|"subscribe"| A2
```

Leave `workers` out until a job slows the site down.

#### Move to the new database (when the main database passes about 3 GB)

**Why then.** The main database uses under 1 GB today (Dec 20) and the volume holds 5 GB, the most Railway's Hobby plan allows. A bigger volume needs the Pro plan, at $20 a month. Compressed hypertables put that off. PostGIS or pgvector can also trigger this move, if a feature needs one first.

**What changes.** Postgres moves to Timescale's **`timescaledb-ha`** image, which has three extensions in one:

- **TimescaleDB:** time-series tables (hypertables), compression and continuous aggregates
- **PostGIS:** maps and shapes, used from Phase 5
- **pgvector:** AI search, used in Phase 6

Use a **pinned tag on Postgres 18**, the same major version as today, and confirm that the tag's notes list all three extensions.

**What also moves.** The `polling` database moves into the same database as a `polls` schema, so Mycroft runs one Postgres instead of two.

**The steps:**

1. **Update `db-backup` and `db-restore` first.**
   - A TimescaleDB restore must call `timescaledb_pre_restore()` before and `timescaledb_post_restore()` after.
   - It must not use `pg_restore -j`.
   - It must use the same image and TimescaleDB version on both sides.
2. **Update CI to use the same pinned image** for its migration, test and restore checks. Otherwise the first hypertable migration fails in CI.
3. **Rehearse on `staging`:**
   - Dump production and restore it into the new database.
   - Compare row counts per table.
   - Point staging's services at it.
   - Run the `e2e/` smoke tests.
4. **Switch production in a short maintenance window**, at a quiet hour:
   - Stop the writers (`market-feed` and the cron jobs).
   - Take a final dump and restore it.
   - Change `DATABASE_URL`.
   - Start the writers again and check.
5. **Keep the old databases read-only for two weeks**, which runs past the release, then remove them.

```mermaid
sequenceDiagram
    participant Old as Old Postgres 18
    participant St as staging
    participant New as New Postgres<br/>(timescaledb-ha)
    participant App as api and writers
    Note over St,New: Rehearsal on staging, as often as needed
    Old->>St: dump production
    St->>New: restore with pre and post restore steps
    St->>St: compare row counts, run e2e tests
    Note over Old,App: Switch, in a short window
    App->>App: stop market-feed and cron jobs
    Old->>New: final dump and restore
    App->>New: change DATABASE_URL, start writers
    App->>App: check health, ticks, row counts
    Note over Old: Read-only for two weeks, then removed
```

#### Turn the time-based tables into hypertables (after the database move)

| Table | Becomes | Settings |
|---|---|---|
| `market_ticks` (F-20) | Hypertable | Compressed after 7 days. Two continuous aggregates, 1-minute and 1-hour, which the charts read |
| `signal_archive` (F-50) | Hypertable | Small, so no compression yet |
| `market_snapshots` | Hypertable, after a migration adds `captured_hour` to its primary key (today the key is `id` alone) | Compressed after 30 days |
| `result_snapshots` | Stays a plain table for now | Its keys have no time column and it's small. Revisit if replay queries get slow |

A table can become a hypertable only if every primary and unique key includes its time column. That's why section 5.2 builds the new tables that way from the start.

Hypertables, compression policies and continuous aggregates are written as raw SQL inside Prisma migrations. Check that CI's schema drift check accepts them (section 15).

**Scaling up is done when:**

- [ ] `api` runs **2 copies** with **one** Kalshi socket, and live prices reach browsers connected to either copy.
- [ ] No `node-cron` schedule is left inside `api`, and each job runs as its own Railway cron service.
- [ ] After the database move: production runs on `timescaledb-ha`, `db-restore` has restored a dump of it, CI uses the same image, and a chart reads the 1-hour aggregate from a compressed hypertable.

---

## 7. Phase 2: A working Whitehall to test

**Dates:** Sunday, Dec 20 to **Wednesday, Dec 23**. It goes ahead of the rest of Phases 0 and 1.

**Goal:** One working Whitehall app, with every screen open and working, that you can test on the 2020, 2024 and 2026 elections.

**Why it goes first (Dec 20).** For the next two months you're the user, and the question is whether the product feels right. Claude Code builds it; you review, merge and make the calls in section 14. From Dec 24 you use it and list what to change, and you can load more data yourself (section 7.2).

**Three rules, so later phases don't force a rewrite:**

- **Read through the API, never from a service's memory.** After the service split, nothing is shared in memory.
- **Keep table names stable**, so feature code doesn't change when the database does.
- **Put each view's state in the URL as you build it** (replay time, compared elections, selected place). Share links (#198) are then a small job later, not a rewrite.

### 7.1 What you can test on each election

| Screen | 2020 | 2024 | 2026 |
|---|---|---|---|
| **Map and results** | President by state and county; Senate by state; House by district as a table, because the map draws the 2024 district lines | President by state and county; Senate by state; House by district | Senate and House, with county results |
| **Swing (F-11)** | President 2020 to 2024, by state and county | House 2024 to 2026 by district, with redrawn districts marked as not comparable | By county only against the presidential vote, labelled as different offices |
| **Race and place pages** | Past results for the place | Past results for the place | Every one of the 470 races |
| **Replay and the count (F-10, F-16)** | **No** | **No** | Yes, from our Nov 3 snapshots |
| **Scorecard (F-12)** | **No** | **No** | Yes |

**Why three screens are 2026 only.** The replay needs a record of the night as it happened, and we only recorded 2026. The scorecard needs prices and polls from before the election. Our stored prices start on Oct 10, 2026, and our polls cover only 2026 races. On 2020 and 2024 these screens say so plainly instead of showing an empty chart.

### 7.2 Adding more data yourself

The importer built for #137 is one documented command: give it a file, an office and a year. Loading the same file twice changes nothing.

| To add | What it takes |
|---|---|
| House and Senate by county, 2020 and 2024 | MIT's precinct returns, added up to counties. The files we have go down to states (Senate) and districts (House) only |
| Polls for 2020 or 2024 | An archive of old polls. FiveThirtyEight's public files are one; they stopped in March 2025 |
| A replay of election night 2020 or 2024 | Someone else's timestamped record of that night, and the right to use it. Not looked for yet |
| Market prices for 2024 | Kalshi's price history, if its API still serves it. Not checked yet |

### 7.3 The four days

Each row is one pull request, or two if it's large. Section 4.1 still applies, with short specs.

| Day | Work | What it is | Builds on |
|---|---|---|---|
| **Dec 20 to 21** | **Switch on what's built** | Turn on the War Room and the 2026 results in Mycroft's `web` (`VITE_FEATURE_WAR_ROOM` and `VITE_FEATURE_ELECTION_DASHBOARD`), then rebuild it. **Done Dec 20.** The results show in the War Room (`/war-room/night`, the map's Results layer and the race pages). The home page doesn't read them: `VITE_FEATURE_ELECTION_DASHBOARD` only adds a "Markets" link to the older pages. Whitehall's home fixes that | Already in the code |
| | **Fix the broken feeds** | Point the polls code at VoteHub's new address, after checking it in VoteHub's own documentation. Find out why the fuel sync fails after a restart | Section 3 |
| | **#137** Past results into the database | Load the MIT Election Lab results we already have into `historical_results`: President by state and county, Senate by state, House by district | Data that F-11, F-14 and F-17's Past results layer all read |
| | **#138** Read APIs | Endpoints for results over time (replay), a two-election comparison (swing), and scorecard inputs (prices and poll averages at set times, against final results) | One read layer for F-10, F-11 and F-12, with tests |
| | **Whitehall's shell** | The tab strip, find box and tokens replace the War Room rail. Every War Room screen opens inside it, and old links redirect (section 4.4) | `docs/prototypes/whitehall/source/whitehall.css` |
| | **F-17** Whitehall map | One real, pannable MapLibre map with the War Room map's 7 layers and 3 geographies, used on every screen | `CODE/src/features/war-room/map/`, the prototype's `WhMap.dc.html` |
| **Dec 22** | **F-10** Election-night replay (#139), with **F-16** How the count came in | Play, step and scrub Nov 3 to the last call; map, seats, call log and prices move together; gaps stay gaps. A pane shows the share counted over time per state and county | #138, the Nov 3 record (confirmed, task 0.3), final counts (not `percent_reporting`) |
| | **F-11** Swing explorer (#140) | Compare two elections for every county or district: map, table, filters, scatter; place profiles. Update F-11's spec input first: it should compare any two elections, not just against 2024 | #137, #138, F-17 |
| | **F-12** Signal scorecard (#141) | Brier score, races called right, coverage, the cut-off time, biggest misses, calibration | #138, stored hourly prices and poll averages. It doesn't wait for F-20 or F-50 |
| **Dec 23** | **Home and race page** | The result as Whitehall's home, the race page with the dossier's panels, and post-election mode (#191), so nothing counts down to Nov 3 | F-17, the shell |
| | **F-13** Certification updates (#153) | Move `CIVICAPI_FINALS_UNTIL` past Jan 6 and deploy `admin` to Mycroft, so certifications can be entered as states finish | `certification_events`, empty today |
| | **Full test** | Go through section 7.4 on the live site, fix what fails, deploy | Everything above |

```mermaid
flowchart LR
    ON["Switch on War Room<br/>and 2026 results"] --> SH["Whitehall's shell"]
    P137["#137 past results"] --> P138["#138 read APIs"]
    REC["Nov 3 record<br/>confirmed (0.3)"] --> F10
    SH --> F17["F-17 map"]
    P138 --> F10["F-10 replay,<br/>F-16 count"]
    P138 --> F11["F-11 swing"]
    P138 --> F12["F-12 scorecard"]
    F17 --> F10
    F17 --> F11
    F17 --> HOME["Home and<br/>race page"]
    FEED["Fix polls feed"] --> F12
    F10 --> TEST["Full test, Dec 23"]
    F11 --> TEST
    F12 --> TEST
    HOME --> TEST
```

**What isn't in it:** CSV downloads, the `/data` page, trust pages, the domain and Cloudflare (Phase 3), the special elections tracker and the seat simulation (Phase 4), and Early vote, which stays hidden until the next general election.

### 7.4 Done when

Checked Dec 20 on the `phase-two` branch, against a local copy of the database (election night as rehearsed, plus every past result). A box is ticked only where the branch meets it. The branch was merged and deployed on Dec 20; the notes marked **Live** say what was checked on the live site on Dec 21.

- [ ] Whitehall opens at Mycroft's web address. Every tab opens a working screen, and no old `/war-room/...` link gives a 404. **On the branch: yes** (every tab, and every old address redirects with its query and hash, checked by the browser tests). **Live: deployed Dec 20.** Whitehall opens at `/` and `/war-room` opens; every tab hasn't been gone through on the live site yet.
- [x] The map shows the 2020 and 2024 presidential results by county, and 2026 Senate and House results, and the totals match the source files. All 51 state and 3,142 county totals for both years equal MIT's files, vote for vote. **Live: the import has been run on Mycroft's database** (the compare API gives all 3,142 counties, checked Dec 21). The map hasn't been checked against the source files on the live site.
- [x] Swing compares 2020 with 2024 by county, and 2024 with 2026 by House district (235 compared; 181 left out as redrawn, 19 as not two-sided). **Live: the same counts** (Dec 21).
- [ ] The replay plays Nov 3 from first close to last call and loads in **under 3 seconds** (#145). Its final frame matches the final results. **Plays and matches: yes. Under 3 s: only on a fast connection.** The night is 299 KB compressed; at 1.6 Mbps the controls show after about 5 s. Splitting `/api/v1/replay/2026` is a Phase 3 task (#145).
- [x] The scorecard shows a score, its coverage and its cut-off time for 2026. On 2020 and 2024 it says why there's none.
- [ ] Polls, national polls, prices, the economy and fuel prices load without an error. **Polls: fixed and live** (VoteHub's new service; national polls fetched on the live site Dec 21). **Fuel: EIA refused requests Dec 19 and 20;** the scheduled run on Tue Dec 22, 9:20 AM ET is the check. Prices and the economy read the stored data and show their date.
- [x] Every screen works in light and dark, and at phone width. Every screen was opened at 1440 px light and 390 px dark: none scrolls sideways.
- [x] Each feature has a spec in `specs/NNN-name/` (001 to 010), merged code, and a line in `e2e/tests/pages.spec.ts` (71 browser tests pass).

### 7.5 Where Phase 2 stands (Dec 21)

**Built on `phase-two`, merged into `Mycroft_post_election_branch` and deployed on Dec 20** (#214, then #218). `web`, `api` and `admin` run commit `4b28077e`.

| Spec | What |
|---|---|
| 001 | Past results in `historical_results`: President by state and county, Senate by state, House by district, 1976 to 2024 (#137) |
| 002 | The read APIs: replay, compare, places, scorecard (#138) |
| 003 | Whitehall's frame: tabs, find box, record and status line, light and dark, old addresses redirect |
| 004 | F-17, one map with every layer and geography, used on every screen |
| 005 | F-11, compare any two elections, and place profiles |
| 006 | F-12, the signal scorecard |
| 007 | F-13, certification entries in `admin` and on the result (contract 1.3.0) |
| 008 | F-10 and F-16, the replay and how the count came in |
| 009 | The result as the home, post-election mode (#191), election night |
| 010 | The race page and the list of all 470 races |

Also: polls read VoteHub's new service, the fuel sync says why it fails and no longer refetches on restart, 18 major-party candidates in the map's past files are no longer "other", and a race that went to a runoff says so everywhere.

**Checks on the merged branch:** web lint, types, 543 tests and build; backend 360 tests on a fresh database with no schema drift; admin types and build; 71 browser tests.

**The owner steps (each changes the live site):**

1. ~~Merge `phase-two` into `Mycroft_post_election_branch`.~~ **Done Dec 20** (#214, #218). Whitehall is the live home page.
2. ~~Run the past-results import on Mycroft's database.~~ **Done:** the live compare and elections APIs return 1976 to 2024 (checked Dec 21).
3. Final results keep being re-read past Jan 6. **The code now defaults `CIVICAPI_FINALS_UNTIL` to Jan 31, 2027**, so this is needed only if `api` sets its own earlier value. Not checked on Dec 21.
4. ~~Deploy `admin` to Mycroft~~ (**done Dec 20**). Still to do: enter the states' certification deadlines, and put Cloudflare Access in front of `admin`, which has no second factor. Neither was checked on Dec 21.
5. **Go through section 7.4 on the live site**, then use it and list what to change (from Dec 24).

**Known gaps:**

- Redistricting isn't confirmed for ME 2004, FL and VA 2016, PA 2018 and NC 2020. Nine Louisiana races show no result.
- Population density is empty until the Census Gazetteer file is loaded.
- Kalshi contract names are matched to candidates by a rule not yet checked on real rows.
- The older prices and polls endpoints don't filter out test data.
- Some phone touch targets are under 40 px (map credits, pollster and office links).
- The scorecard's (proposed) choices: one cut-off at a time (default 6 PM ET Nov 3), prices at most 6 hours old, a one-sided price scored as 1 − p, ranked choice scored on first choices.

---

## 8. Phase 3: Whitehall's public release

**Dates:** Feb 8 to Feb 26, 2027. **Release: Friday, Feb 26** (F-09) *(proposed)*. It was Jan 15 until Dec 20. Until the release, Mycroft is mainly for one user.

**Goal:** Ship Whitehall to the public, safely, on its own domain.

### 8.1 Tasks

| Feature or task | What | Target |
|---|---|---|
| **Scale up for visitors** (section 6.7) | Split `backend/` into services and add Redis, so `api` can run 2 copies. Rehearse on a temporary `staging`, which then serves the release QA | Feb 8 to 12 |
| **Nightly exports** | CSV and Parquet files of every public dataset, described below this table. Moved here from Phase 1 on Dec 20 | Feb 15 to 17 |
| **F-15** CSV export (#143) | A CSV button on every table, carrying the source and the "as of" time | Feb 15 to 16 |
| **F-03** `/data` page (#144) | Downloads and methodology. It reads the export manifest | Feb 17 to 19 |
| **F-07** Dataset versions, DOI and changelog | Each dataset release gets a version, a DOI and a "cite this" line. A changelog lists every revised number. The DOI may be cut (section 4.3) | Feb 17 to 19 |
| **F-05** Trust pages (#194, #195) | Privacy, terms, attribution, and "report a data error" with no account needed. New `data_error_reports` and `corrections` tables | Feb 17 to 19 |
| **F-09** Release work | What your testing turned up; the research rail (#142); the Whitehall name, page metadata and domain (#192); production checks (#145); updates sign-up (#196) | Feb 17 to 21 |
| **Cloudflare** | Point the domain's DNS through Cloudflare. Cache public GETs by their `Cache-Control` headers. Set SSL to "Full (strict)" | Once the domain is chosen; no later than Feb 19 |
| **Security re-check** (#197) | Re-check the Oct 29 security review, including M4 (the Gemini chat) and M5 (login lockout) | Feb 19 to 22 |
| **Code freeze** (#146) | From Monday Feb 22, only fixes merge | Feb 22 |
| **QA** (#146) | Full pass on staging, then production: every screen, light and dark, phone, slow network | Feb 22 to 25 |

**A Cloudflare detail for live prices.** Cloudflare closes a connection that sends nothing for 100 seconds. The SSE price stream already sends a regular ping. Check that it goes out at least every 30 seconds.

**The nightly exports:**

- **What:** A `cron-export` Railway cron service runs, exits, and is billed only while it runs. It writes each public dataset as CSV and Parquet to a new **`exports` bucket** every night. It also writes a small manifest file listing each dataset with its version, row count and export time.
- **How:** DuckDB's Node package can read Postgres and write both formats, which keeps this job in TypeScript.
- **Each file's header rows** carry the source, licence, credit line and export time, as the Data screen in the prototype shows.
- **Who uses the files:** the `/data` page (F-03), versioned datasets (F-07), and the Python models in Phase 4.

### 8.2 Architecture at the release

```mermaid
flowchart LR
    U["Visitors"] --> CF["Cloudflare<br/>DNS, CDN cache,<br/>DDoS protection"]
    CF --> WEB["web<br/>Whitehall"]
    CF --> API["api<br/>2+ copies"]
    CF --> EB[("exports bucket<br/>CSV and Parquet<br/>for /data")]
    API --> PG[("Postgres 18")]
    API --> RD[("Redis")]
    BG["market-feed, results-ingestor,<br/>cron-* jobs"] --> PG
    BG --> RD
    BG -->|"nightly files"| EB
    MON["Sentry, analytics,<br/>uptime checks"] -.-> WEB
    MON -.-> API
```

### 8.3 Done when

- [ ] `api` runs 2 copies with one Kalshi socket, and the service split in section 6.7 is done.
- [ ] Whitehall is served on its own domain through Cloudflare, and the `e2e/` smoke tests pass against production.
- [ ] Sentry shows no new errors and the uptime checks stay green for 48 hours after the release.
- [ ] The security re-check (#197) has no open high or medium findings, or each remaining one is accepted in writing.
- [ ] `/data` offers every listed dataset as CSV and Parquet, each with its version.
- [ ] Every War Room screen opens inside Whitehall's shell, and an old `/war-room/...` link lands on the matching Whitehall screen.

---

## 9. Phase 4: The Python model layer

**Dates:** Mar 1 to Apr 9, 2027 *(proposed)*.

**Goal:** Add Python for the statistics TypeScript is weak at, and ship the first model (F-60), without letting two languages drift apart.

**Why Python, and why only here.** Simulations, correlations and statistical models are what Python's libraries are built for. Everything users touch stays in TypeScript. Python only reads inputs and writes versioned results, and the API serves them.

### 9.1 Step 4.1: set up `models/` (Mar 1 to 5)

**Built Dec 26, 2026, ahead of its dates** (`specs/022-forecast-models/`). Python checks its output against the JSON Schema directly, so Pydantic wasn't needed. `sql/roles.sql` still has to be run in production, and there is no cron job yet.

- [x] **A uv project** in `models/` (uv installs packages and pins their versions) with ruff, pytest, Polars, DuckDB, NumPy, SciPy and statsmodels. Add the rest only when a model needs them.
- [x] **A Dockerfile and a CI job** that runs ruff and pytest when files in `models/` change.
- [x] **A Prisma migration for `model_runs`** and the first `model_*` tables. Python never changes the schema.
- [x] **Two database roles:** `models_reader` reads inputs, and `models_writer` can write only to `model_*` tables.
- [x] **Generated shapes:** Zod schemas → JSON Schema → Python, with a CI check that the generated files are up to date.
- [x] **A contract test:** CI runs a tiny model job on fixture data and checks that the API's Zod schemas accept its output.
- [x] **`runs.py`**, the bookkeeping every model shares:
  - start a `model_runs` row
  - save the inputs as a Parquet snapshot in the bucket
  - record the input hash and git commit
  - mark the run succeeded or failed
  - publish it

### 9.2 Step 4.2: F-60, Monte Carlo seats and tipping points (#150), Mar 8 to Apr 9

- **What it does:** thousands of correlated simulations (a shared national swing, plus regional and demographic error) give seat distributions and the tipping-point seats. It fills the tipping-point panels that say "Coming soon" today.
- **Open question for the spec.** #150 says it builds on the forecast model (#149), and that model isn't on Whitehall's list. The spec must name F-60's inputs instead, for example market prices, poll averages and past results.
- **How it runs:** as a Railway cron service, `model-seats`, once a day. The API reads the latest published run, and the page shows the run time, the model version and a link to the method.

### 9.3 Alongside: F-14, the special elections tracker (#176)

- **Due:** before the first 2027 special election it covers.
- **What it is:** a calendar and results page per special election, each margin set against the district's 2024 presidential baseline, and a running overperformance index by party.
- **If a special comes sooner:** F-14 doesn't need Python, so it can move ahead of this phase.
- **Stack:** TypeScript. It uses `results-ingestor` on special-election nights, plus #137's past results.

### 9.4 How a model run works

```mermaid
sequenceDiagram
    participant C as Railway cron
    participant P as model-seats (Python)
    participant DB as Postgres
    participant B as Bucket
    participant A as api (TypeScript)
    C->>P: start the daily run
    P->>DB: add a model_runs row, status RUNNING
    P->>DB: read inputs (as models_reader)
    P->>B: save the inputs as a Parquet snapshot
    P->>P: simulate thousands of elections
    P->>DB: write model_* rows with run id, input hash, git commit
    P->>DB: mark the run SUCCEEDED and publish it
    A->>DB: read the latest published run
    Note over A: Whitehall shows run time, model version, method link
```

### 9.5 Done when

- [ ] A scheduled Python run writes a published, versioned result, and Whitehall shows it with its run time and method link.
- [x] The contract test runs in CI, and a deliberate mismatch makes it fail.
- [x] Re-running a past run from its saved Parquet inputs gives the same output (with the same random seed).
- [ ] F-14 shows at least one 2027 special against its baseline.

---

## 10. Phase 5: Whitehall after the release

**Dates:** mid-April to July 2027, and on *(proposed)*. **Order:** PLAN.md §0.4, row 17.

**Databases:** #162 and #171 need PostGIS, so move to the new database first if that hasn't happened yet (section 6.7). A hypertable named below can be a plain table until then.

| Order | Issue | What | Option B pieces it uses |
|---|---|---|---|
| 1 | #198 Share links | Copy-link buttons that reopen a view exactly, and "Download image" with the source and time printed on it | URL state (built in Phase 2); share images drawn on the server with Satori in TypeScript |
| 2 | #177 "What's still out" | An open estimate of the uncounted vote on election nights, never a race call. Done when a backtest on the 2026 snapshots is published | **Python** model with a backtest; the results snapshots hypertable; builds on F-16 |
| 3 | #162 Redistricting tracker | New 2028 maps, each new district's lean recomputed from precinct results, old and new side by side | **PostGIS** shapes with spatial indexes; precinct reallocation in **Python** (GeoPandas, tobler); map tiles as **PMTiles** files in the bucket, served through Cloudflare |
| 4 | #179 "As of" | Show any chart as it stood on a date, with embeds and permanent links | Append-only tables: "as of" means the newest row at or before that time. No new tools |
| 5 | #148, #161 The 2028 map | The 2028 Senate map, retirements, the race universe and early signals | TypeScript and the existing map |
| 6 | Then: #158, #172, #184, #147, #170, #169 and #171, #174 | The turnout layer, the 2028 primary tracker, streamer mode, comparison mode, "places like this", governors, legislatures and precincts, and the weekly brief | #170 uses **Python** (scikit-learn clustering); #171 uses PostGIS. The rest is TypeScript |

**Not before Phase 6:** anything that needs accounts or the public API, because they're part of the suite.

### 10.1 Phase 2C: the 2028 forecast, beside Phase 5

Decided Dec 21 (PLAN.md §0.2): Whitehall forecasts 2028 as well as analysing 2026. The features, rules and stages are in `Phase_2C.md`; this section only places them among the phases. The stage dates are proposed.

| Stage | When *(proposed)* | Goal | Needs first |
|---|---|---|---|
| 2C.0 Capture | Now to January | Keep the inputs that can't be backfilled | F-20, F-50, Phase 1B (Phases 0 and 1) |
| 2C.1 Foundations | Mid-April to June 2027 | A fundamentals-only forecast, backtests, the 2028 hub | Phase 4: `models/`, `model_runs` and F-60's simulation engine |
| 2C.2 First public forecast | July to September 2027 | The presidential forecast, public and frozen daily | The polling design (F-80) |
| 2C.3 Get scored | October to December 2027 | A live record on the November 2027 elections; scenario tools | F-12's scorecard, the F-50 archive |
| 2C.4 The full cycle | January to August 2028 | Senate and House, the primaries | #162, for House districts on new lines |
| 2C.5 Election night | By September 2028 | The live estimate and "when will we know" | #177 |

- **Same stack.** Models are Python in `models/` and write only `model_*` tables; every screen is TypeScript. No new service beyond one cron job per model.
- **It shares months with this phase.** Stage 2C.1 and the table above both fall in mid-April to June 2027. Until one order is set, the items on the forecast's path go first: #162, #148 and #161, and #177.
- **Done when** each stage's goal is met and its runs are frozen in the archive. 2C doesn't end before November 2028.

**Finish the War Room merge, then rename the code** *(proposed)*. Early in Phase 5, once the release is stable:

1. Redraw the War Room screens that moved over as they were (section 4.4) in Whitehall's look.
2. Delete the War Room shell and its styles.
3. Change the code's `war-room` names (folders, routes, flags). A rename before the release would cause merge conflicts in every open branch.

**Done when** the release plan for each item is met. Phase 5 doesn't end on a date; it hands over to Phase 6 when Whitehall is declared shipped.

---

## 11. Phase 6: The Mycroft suite

**Dates:** after Whitehall ships. No dates yet. Everything here is deferred by PLAN.md §0.1.

**Goal:** Turn Whitehall's platform into a suite of apps that share one API, one database and one sign-in.

**Order** (PLAN.md §5.6, with Whitehall's release as step 1):

| Step | What | Option B pieces |
|---|---|---|
| 2 | **Shared accounts and the API description** | **Better Auth**, with one users table that merges today's admin, researcher and chat users, roles, and a session cookie on the parent domain so one sign-in covers every app (#151, F-01). An **OpenAPI** description of `/api/v1` generated from Zod, with app clients generated from it |
| 3 | **The hub** | **Astro**, rendered on the server: the landing page (today's `Landing_page_suite`), sign-in, `/data`, and object pages and race memos that search engines can index (#156, #152) |
| — | **Public API and AI access** | API keys (#159, F-02); the **MCP server** over the public API (#183); the research assistant (F-06) |
| — | **Ask the data** | **DuckDB** over the public Parquet exports, with read-only checks and limits (#165), then the query builder (#154). It never touches the production database |
| 4 | **Markets** | In its own repo, with the `shared` UI package (F-21 to F-23) |
| 5 | **legAI**, then the rest | legAI moved onto the core API (F-30 to F-32); then Money (F-40 to F-42), Referee (F-51, F-52), Simulator (F-61, F-62) and the voter guide (F-70) |

**War Room screens that move on.** The markets, outside money and simulator screens that Whitehall carries from the War Room (section 4.4) move to Markets, Money and Simulator when those apps are built.

### 11.1 The target architecture (the end of Phase 6)

```mermaid
flowchart LR
    U["Browsers"] --> CF["Cloudflare"]
    DEV["Researchers<br/>with API keys"] --> CF
    AIC["AI clients"] --> CF
    CF --> HUB["hub: Astro<br/>landing, sign-in, /data,<br/>object pages"]
    CF --> APPS["apps: React + Vite<br/>Whitehall, Markets, legAI,<br/>Money, Referee, Simulator"]
    CF --> API["api: /api/v1<br/>OpenAPI, Better Auth,<br/>API keys, SSE"]
    CF --> MCP["mcp server"]
    HUB --> API
    APPS --> API
    MCP --> API
    API --> PG[("Postgres + TimescaleDB,<br/>PostGIS, pgvector")]
    API --> RD[("Redis")]
    API --> DK["DuckDB over<br/>Parquet exports"]
    BG["TypeScript services<br/>feeds, workers, cron"] --> PG
    PY["Python model jobs"] --> PG
    style PY fill:#fef3c7,stroke:#b45309,color:#000000
```

**Done when** a second app (Markets) runs on the shared API, and one sign-in works across two subdomains.

---

## 12. What blocks what

The arrows read "must come before".

```mermaid
flowchart TB
    C0["Constitution (0.1)"] --> SPEC["Every feature spec"]
    T0["F-20 ticks, F-50 archive"] --> HT["Hypertables (6.7)"]
    P137["#137 past results,<br/>#138 read APIs"] --> F12["F-12 scorecard"]
    P137 --> F11["F-11 swing"]
    ST["Temporary staging (1.1)"] --> DB["Database move (6.7)<br/>when past 3 GB"]
    ST --> SPLIT
    BK["Backup and restore updated<br/>for TimescaleDB"] --> DB
    DB --> HT
    SPLIT["Service split + Redis<br/>(6.7, in Phase 3)"] --> SCALE["api with 2+ copies"]
    EXP["Nightly exports (8.1)"] --> F03["F-03 /data"]
    F03 --> F07["F-07 versions, DOI"]
    COPY["Copy legacy prices<br/>and documents"] --> LEG["Retire legacy project (1.3)"]
    REC["Nov 3 record confirmed (0.3)<br/>done Dec 20"] --> F10["F-10 replay"]
    F10 --> F16["F-16 count"]
    F16 --> S177["#177 still out"]
    DOM["Domain chosen (#192)"] --> CFL["Cloudflare"]
    CFL --> REL["F-09 release, Feb 26"]
    SCALE --> REL
    F03 --> REL
    WRM["Whitehall's shell and<br/>War Room merge (4.4)"] --> WORK["Working Whitehall,<br/>Dec 23 (7.4)"]
    F10 --> WORK
    F11 --> WORK
    F12 --> WORK
    WORK --> USE["Your testing"] --> REL
    REL --> PYL["Python layer (4.1)"]
    PYL --> F60["F-60 seats"]
    PYL --> S177
    REL --> SUITE["Phase 6 suite"]
```

---

## 13. Rough monthly cost by phase

Railway bills actual use, and almost all of ours is memory, at $10 per GB a month. The first two rows were measured on Dec 20, 2026. The rest are estimates from them, outside election nights. They replace the earlier $60 to $140 estimate for Phase 1, which was far above what we use.

| When | What's running | Rough monthly cost |
|---|---|---|
| Today, Mycroft | `web`, one `api`, two Postgres databases, backups (about 0.6 GB of memory) | About **$7** |
| Today, legacy project | The same again, plus two old frontends and the old admin | About **$6** |
| Phase 0 | Mycroft, plus free tiers of Sentry, analytics and uptime | No real change |
| Phase 2 | Adds `admin`, for entering certifications | Under **$1** more |
| Phase 1 | Adds nothing new. The legacy project stops | About **$7 to $10**, and **$6 less** for legacy |
| Phase 3 | Adds a second `api` copy, `market-feed`, Redis and a nightly export job, behind Cloudflare's free plan | Adds about **$5 to $10** |
| Phase 4 | Adds short daily Python runs | Adds a few dollars at most |
| Past 5 GB of database | Railway's Pro plan, for a bigger volume | **$20** plan instead of $5 |
| Phase 6 | Adds the hub, the MCP server and more apps | Work out from real use at the time, plus Anthropic usage for AI features |

The whole Railway account, with the projects that aren't Mycroft, was $23.60 on the last invoice (Nov 16 to Dec 16). The Hobby plan's $5 fee includes $5 of use. Check the usage page after each phase.

Election nights add a few extra `api` copies for a few hours, once the service split is done.

---

## 14. Decisions needed, and by when

Recommended answers are in **bold**.

| # | Decision | Needed by | Blocks | Recommendation |
|---|---|---|---|---|
| 1 | ~~Is the Nov 3 record in Mycroft's `Postgres`?~~ | Done | F-10 | **Yes, confirmed Dec 20.** Only certifications are missing (section 3) |
| 2 | ~~Add a `staging` environment?~~ | Done | The service split, QA | **Decided Dec 20: only when a risky change needs it, then delete it** |
| 3 | Which markets F-20 follows, now that all the 2026 ones have settled | Dec 28 | F-20 | **The 2027 specials and 2028 control and presidential markets Kalshi has open** |
| 4 | Which ratings and models go into the archive (F-50)? | Dec 28 | F-50, F-12 | **Start with the prices and poll averages we store; add each rating source after its terms are checked** |
| 5 | ~~Remove the anonymous Gemini chat (M4)?~~ | Done | #197 | **Removed Dec 21** (task 0.7) |
| 6 | Delete the legacy project, a week after stopping it | Jan 22 | Saving about $6 a month | **Yes, after the copies in section 6.4 are checked** |
| 7 | The scorecard's cut-off time | Dec 22 | F-12 | The prototype uses **6:00 PM ET on Nov 3**; confirm it |
| 8 | The domain | Jan 29 | Cloudflare, F-09 | Choose early: DNS, SSL and Cloudflare need a few days of slack |
| 9 | Is Feb 26 still right for going public? | Feb 5 | Phase 3 | If it's still only for you, skip the service split and Cloudflare, and go on to Phase 4 |
| 10 | Where DOIs are registered | Feb 15 | F-07 | **Zenodo**, as proposed; if it isn't set up, cut the DOI first |
| 11 | Which War Room screens move into Whitehall in Phase 2, and which move as they are (section 4.4) | Dec 21 | Phase 2 | **All of them under Whitehall's shell; Signals, the simulator and News as they are; Early vote hidden until the next general election** |
| 12 | When the code's `war-room` names change | Mar 1 | Nothing before the release | **After the release, early in Phase 5** |
| 13 | The `timescaledb-ha` image tag | When the database passes about 3 GB | The database move | **A pinned tag on Postgres 18 that lists TimescaleDB, PostGIS and pgvector** |

---

## 15. Risks across the phases

| Risk | Phase | What to do |
|---|---|---|
| **Four days is tight for Phase 2** | 2 | Build in the order in section 7.3, so the map, past results and replay land first. Each piece merges on its own, so the site works every evening. If it gets tight, use the cuts in section 4.3. The two things most likely to slow it are pull requests waiting for your review and the Claude plan's usage limits |
| **One process does everything** | 1, 2 | Accept it for one user. Keep `api` at exactly one copy. If an overnight job slows the site, move that job to its own cron service first |
| **Legacy data is lost when the project is retired** | 1 | Copy the prices and raw documents, compare counts, and keep a final backup before anything is deleted (section 6.4) |
| **The service split lands close to the release** | 3 | It's the first job in Phase 3, one PR per move, each one reversible. If it slips, release with one copy behind Cloudflare's cache |
| **The database move loses or changes data** | Later | Rehearse on a temporary staging. Compare row counts per table. Keep the old databases read-only for two weeks |
| **A TimescaleDB dump doesn't restore** | Later | Use pre and post restore steps, no `pg_restore -j`, and the same image everywhere, including CI and `db-restore` |
| **CI's schema drift check fails on hypertables or aggregates** | Later | They're raw SQL inside migrations. Run the drift check on the first hypertable migration before merging it |
| **Railway cron runs in UTC** | 1, 3 | Convert every New York schedule, and check them again after daylight saving time changes (Mar 14 and Nov 7, 2027) |
| **Cloudflare drops the live price stream** | 3 | Send an SSE heartbeat at least every 30 seconds, and bypass the cache on the stream's path |
| **Tick storage grows faster than planned** | 0 on | Check size weekly. Plan the database move at about 3 GB. Alert past 70% of the 5 GB volume |
| **Two languages slow things down** | 4 | Python only for models. One CI pipeline. The contract test catches drift between the two sides |
| **The War Room merge adds work to a tight week** | 2 | Move screens and switch tokens only; redraw in Phase 5. Keep each screen's tests passing as it moves. Use the fallback in section 4.4 |
| **Spec inputs fall out of step with the prototype** | 2 | Update F-11's spec input (any two elections, 2018 to 2026) before running `/speckit-specify` |

---

## 16. Words used in this file

More words are explained in the tech stack review's glossary (§12).

| Word | Meaning |
|---|---|
| **Service** | One program running on Railway, with its own logs, settings and number of copies |
| **Replica (copy)** | Running the same service more than once, so more visitors can be served |
| **Cron service** | A Railway service that starts on a schedule, does one job and exits |
| **pg-boss** | A job queue stored in Postgres: one part of the system adds a job, and a worker picks it up |
| **Redis** | A very fast in-memory store. Here it passes live prices between services and keeps shared counters. It's never the source of truth |
| **Pub/sub** | Publish and subscribe: one service publishes a message to a channel, and every subscriber gets it |
| **SSE** | Server-sent events: the server keeps a connection open and pushes updates, such as prices, to the browser |
| **Hypertable** | A TimescaleDB table that is split into chunks by time automatically, so time-based reads stay fast and old chunks can be compressed |
| **Continuous aggregate** | A summary table, for example one price per minute, that TimescaleDB keeps up to date by itself |
| **PostGIS** | A Postgres extension for shapes and maps: "which precincts are inside this district?" |
| **pgvector** | A Postgres extension for AI search by meaning |
| **Parquet** | A file format for tables that is compact and fast to analyse; CSV's big sibling |
| **DuckDB** | A small analytics database that runs inside a program and reads Parquet files directly |
| **CDN** | A content delivery network (Cloudflare here) that keeps copies of pages and files close to visitors |
| **`Cache-Control`** | A response header that tells browsers and the CDN how long they may reuse a response |
| **uv, ruff, pytest** | Python tools: uv installs packages, ruff checks style, pytest runs tests |
| **Pydantic** | Python's version of Zod: it checks that data has the right shape |
| **Contract test** | A test that checks that two parts of a system (here TypeScript and Python) agree on the shape of shared data |
| **PMTiles** | One file that holds a whole map's tiles, served from a bucket |
| **Spec Kit** | The tool that turns each feature into a spec, a plan and tasks before coding (section 4.1) |
