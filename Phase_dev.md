# Mycroft development phases (Option B, Whitehall first)

Written Dec 3, 2026. Updated Dec 19, 2026: the War Room dashboard merges into Whitehall (section 4.4). This file breaks the build of Mycroft into phases using the accepted tech stack, **Option B: TypeScript product, Python models** (`docs/plans/mycroft-tech-stack-options.md`).

**How this file fits with the others**

| File | What it holds |
|---|---|
| `PLAN.md` section 0 | The decisions, the feature list (F-nn) and its order. **If this file and PLAN.md §0 disagree, PLAN.md wins** until one of them is updated |
| `docs/plans/mycroft-tech-stack-options.md` | Why Option B, and what each tool is, with pros and cons. Read it when a tool here is new to you |
| **This file** | The phases: what to build in what order, which Option B pieces each phase adds, and how you know a phase is done |

Dates marked *(proposed)* are new in this file and aren't in PLAN.md yet. Every other date comes from PLAN.md §0.4 and §0.5.

---

## Contents

1. [How to read this](#1-how-to-read-this)
2. [The phases at a glance](#2-the-phases-at-a-glance)
3. [Where we are on Dec 3](#3-where-we-are-on-dec-3)
4. [Rules for every phase](#4-rules-for-every-phase)
5. [Phase 0: Capture and watch](#5-phase-0-capture-and-watch)
6. [Phase 1: Upgrade the platform](#6-phase-1-upgrade-the-platform)
7. [Phase 2: Build Whitehall's core screens](#7-phase-2-build-whitehalls-core-screens)
8. [Phase 3: Whitehall's public release](#8-phase-3-whitehalls-public-release)
9. [Phase 4: The Python model layer](#9-phase-4-the-python-model-layer)
10. [Phase 5: Whitehall after the release](#10-phase-5-whitehall-after-the-release)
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

  In December the two run side by side as Phases 1 and 2, because the release date (Jan 15) doesn't leave room to do them one after the other.
- **Nothing is rewritten.** Each phase leaves the site working, and every step can be undone. Option B grows out of today's code. It doesn't replace it.
- **Whitehall first.** Phases 0 to 5 are Whitehall only. The rest of the suite (Markets, legAI, Money, Referee, Simulator, shared accounts, the public API, the hub) waits for Phase 6.
- **IDs.** F-nn is a feature in PLAN.md §0.4, and `#nnn` is a GitHub issue. H2, M4 and similar codes are findings in `docs/reviews/SECURITY_REVIEW.md`.

---

## 2. The phases at a glance

| Phase | Name | Dates | Goal | Option B pieces it adds | Features |
|---|---|---|---|---|---|
| **0** | Capture and watch | Dec 3 to Dec 11 *(proposed; PLAN.md says Dec 4)* | Start storing the data we can never get back, and see errors and outages | Tick and archive tables in plain Postgres; Sentry, cookieless analytics, uptime checks | F-20, F-50, F-04 |
| **1** | Upgrade the platform | Dec 7 to Jan 4 | Split the one backend process into services, and move to the upgraded database | `staging`; `api`, `market-feed`, `results-ingestor`, `workers` and `cron-*` services; Redis; Postgres with TimescaleDB, PostGIS and pgvector; hypertables; nightly CSV and Parquet exports; cache headers | None directly. It enables F-03 and F-15 |
| **2** | Build Whitehall's core screens | Dec 7 to Jan 4, alongside Phase 1 | Build the screens the release needs | None. It uses the TypeScript stack | F-13, #137, #138, F-17, F-10, F-16, F-11, F-12 |
| **3** | Whitehall's public release | Jan 4 to Jan 15, 2027 | Ship Whitehall to the public | Cloudflare in front of the domain | F-15, F-03, F-07, F-05, F-09, the War Room merge (section 4.4) |
| **4** | The Python model layer | Jan 18 to Feb 26, 2027 | Add Python for statistics and ship the first model | The `models/` folder, `model_runs`, the TypeScript–Python contract | F-60, F-14 |
| **5** | Whitehall after the release | March to June 2027 | Work through Whitehall's backlog | Share images, PostGIS shapes, PMTiles, more Python models | #198, #177, #162, #179, the 2028 map, finishing the War Room merge, and more |
| **6** | The Mycroft suite | After Whitehall ships (no date yet) | Turn Whitehall's platform into a suite | Better Auth, API keys, OpenAPI, the Astro hub, the MCP server, DuckDB ask the data | F-01, F-02, F-06, then the other apps |

**How these numbers match PLAN.md §0.5.** PLAN.md numbers only the tech stack work. Here, Phase 0 and Phase 1 match PLAN.md's Phases 0 and 1. PLAN.md's Phase 2 (Python) is **Phase 4 here**. PLAN.md's "Later, for Whitehall" is Phase 5, and "Deferred with the suite" is Phase 6. Phases 2 and 3 here are the feature rows of PLAN.md §0.4.

```mermaid
gantt
    title Mycroft build phases (Option B, Whitehall first)
    dateFormat YYYY-MM-DD
    axisFormat %b %d
    section 0 Capture
    F-20 ticks and F-50 archive       :p0a, 2026-12-03, 6d
    F-04 monitoring                   :p0b, 2026-12-07, 5d
    section 1 Platform
    Staging environment               :p1a, 2026-12-07, 2d
    Split backend and add Redis       :p1b, 2026-12-08, 11d
    New database, rehearse and switch :p1c, 2026-12-14, 17d
    Hypertables and exports           :p1d, 2026-12-28, 8d
    section 2 Core screens
    F-13 certification updates        :p2a, 2026-12-03, 29d
    #137 and #138 data and read APIs  :p2b, 2026-12-07, 6d
    F-17 map                          :p2c, 2026-12-10, 8d
    F-10 replay and F-16 count        :p2d, 2026-12-14, 10d
    F-11 swing                        :p2e, 2026-12-21, 7d
    F-12 scorecard                    :p2f, 2026-12-26, 9d
    section 3 Release
    F-15, F-03, F-07, F-05            :p3a, 2027-01-04, 6d
    F-09 release work and Cloudflare  :p3b, 2027-01-06, 5d
    War Room screens into the shell   :p3d, 2027-01-04, 6d
    Freeze and QA                     :p3c, 2027-01-11, 4d
    Release                           :milestone, m3, 2027-01-15, 0d
    section 4 Python
    models folder and contract        :p4a, 2027-01-18, 7d
    F-60 seat simulation              :p4b, 2027-01-25, 33d
    F-14 special elections            :p4c, 2027-01-25, 21d
    section 5 Later
    Whitehall backlog                 :p5, 2027-03-01, 120d
    Finish War Room merge, rename     :p5b, 2027-03-01, 30d
```

---

## 3. Where we are on Dec 3

**Done**

- **Option B accepted** (Nov 26), scoped to Whitehall (PLAN.md §0.2).
- **The Railway "Mycroft" project** (as checked Nov 26) runs `web` (Whitehall) and `api`, both deploying from `Mycroft_post_election_branch`. It also has `Postgres` and `polling` (both Postgres 18, each on a 5 GB volume), `db-backup` and `db-restore`, and the `db-backups` bucket.
- **The CI merge gate** (#209, Nov 30). Types, migrations on empty databases, a schema drift check, every test, the web build, browser smoke tests in `e2e/`, Docker images, the backup restore check and secret scans all report as one check, **CI passed**.
- **The Whitehall prototype** (`docs/prototypes/whitehall/`) designs every release screen.

**Not done**

- **F-20 and F-50 aren't on the branch.** No `market_ticks` or `signal_archive` migration exists yet. PLAN.md set them for the week of Nov 30, and every day without them is data we can't recover.
- **The Spec Kit constitution is still the blank template** (`.specify/memory/constitution.md`). Every feature's `/speckit-plan` checks against it, so it comes first. Its source, `mycroft-spec-inputs/01-constitution.md`, is in the git-ignored folder on your computer, not in the repo.
- **CI passed isn't required yet.** It still has to be made a required check in the branch protection rule on GitHub.
- **Mycroft has no** `admin`, Redis, workers, cron services, exports bucket or `staging` environment.
- **The Nov 3 record and the #136 lock** are known to be in the legacy `Testing_database`. It isn't confirmed that they are in Mycroft's `Postgres`. This blocks F-10.
- **Security findings M4 and M5 are open:** the anonymous Gemini chat is an open LLM proxy, and the researcher login has no lockout.

So Phase 0 is about a week behind PLAN.md's Dec 4. This file proposes **Dec 11**, with F-20 and F-50 first.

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
    H --> I["Railway deploys<br/>staging, then production"]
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

### 4.4 The War Room dashboard merges into Whitehall

**Decided Dec 19.** The War Room dashboard, the pre-election app at `/war-room/*` (`CODE/src/features/war-room/`), merges into Whitehall. Whitehall ships as one app, with one shell, one look and one address. The War Room doesn't carry on as a separate dashboard beside it.

- **One app.** Whitehall's new screens (the prototype in `docs/prototypes/whitehall/`) and the War Room's screens share one React app and one tab strip. Whitehall's shell and tokens (`docs/prototypes/whitehall/source/whitehall.css`) replace the War Room's rail, amber accent and IBM Plex type.
- **Moved, not rebuilt.** Each War Room screen moves over with its data hooks, panels and tests, then takes Whitehall's look. This follows section 1: nothing is rewritten.
- **Old links keep working.** Each `/war-room/...` path redirects to its Whitehall screen and keeps its query string, which already follows the monitor's URL contract.
- **Still Whitehall only.** Screens that belong to a later Mycroft app (markets, outside money, the simulator) move over as they are, with no new work, and go to their own app in Phase 6.

**Where each War Room screen goes** *(proposed)*

| War Room screen (rail item) | Path today | Where it goes in Whitehall | Phase |
|---|---|---|---|
| Command (CMD) | `/war-room` | The result, Whitehall's home. Its live panels (the seat tally by market leader, the watchlist, movers, the macro ticker, the intel feed) move to the election-night screen | 3 |
| Map (MAP, PAST) | `/war-room/map` | The Whitehall map (F-17). The intel panel's Brief, Demographics, Economy, Cost of living and News tabs become panes on the place profile | 2 (the map), 3 (the panes) |
| Race dossier (RACES) | `/war-room/race/:code` | The race page. The dossier's panels (candidates, market, money, profile, race log, terrain) become its panes | 3 |
| Election night (NIGHT) and Wall (WALL) | `/war-room/night`, `/war-room/wall` | Whitehall's election-night screen, with Wall as its full-screen layout. It shares its parts with the replay (F-10), which shows Nov 3. Its first live use is the 2027 specials (F-14) | 3; used live in 4 |
| Signals (MKTS, MONEY, ECON) | `/war-room/signals` | A Signals tab beside the scorecard (F-12): live prices, outside spending and the economy. Moves as it is | 3 |
| Simulator (SIM) | `/war-room/sim`, `/war-room/sim/ec` | Moves as it is, behind its flag, until the Simulator app (Phase 6) | 3 |
| News (NEWS) | `/war-room/news` | Moves as it is, behind `VITE_FEATURE_NEWS` | 3 |
| Early vote (EARLY) | `/war-room/early-vote`, and the map's Early vote tab | Hidden in post-election mode (#191). Comes back before the next general election | 5 or later |

**The merge, by phase**

1. **Phase 2:** build Whitehall's new screens in the War Room's app, reusing its map, data hooks and panels. Don't start a second app or copy a War Room component.
2. **Phase 3, as part of F-09:** Whitehall's shell replaces the War Room rail. Every screen in the table opens from Whitehall's tab strip or find box, and the `/war-room/...` redirects go live. A screen that isn't redrawn yet keeps its layout but uses Whitehall's tokens, so both themes look like one app.
3. **Phase 5:** redraw the screens that moved over as they were, delete the War Room shell and its styles, then rename the `war-room` code (section 10).

**If the release runs late,** Signals, the simulator and News stay at `/war-room/...` behind `VITE_FEATURE_WAR_ROOM` and move in Phase 5. The shell, the home, the map, the race page and the election-night screen still move for the release.

---

## 5. Phase 0: Capture and watch

**Dates:** Dec 3 to Dec 11 *(proposed; PLAN.md says Dec 4)*

**Goal:** Start storing what can't be backfilled, and make sure we find out when something breaks.

**Why it comes first.** Prices and ratings change every day. If we don't store today's values today, they're gone, and the scorecard and replay can never show them. Monitoring comes next because every later phase changes the running system, and we need to see when a change breaks something.

### 5.1 Tasks

| # | Task | Notes | Target |
|---|---|---|---|
| 0.1 | Fill in the constitution with `/speckit-constitution` | From `mycroft-spec-inputs/01-constitution.md` on your computer. Every later spec checks against it | Dec 4 |
| 0.2 | Make **CI passed** a required check | GitHub → Settings → Branches → the rule for `Mycroft_post_election_branch` | Dec 4 |
| 0.3 | Confirm the Nov 3 record and the #136 lock are in Mycroft's `Postgres` | Compare row counts against `Testing_database`. If they're missing, restore them now. This blocks F-10 | Dec 7 |
| 0.4 | **F-20: store every Kalshi price change** (#178, storage only) | A new `market_ticks` table, written by the existing Kalshi socket in `api`. No screens yet | Dec 7 |
| 0.5 | **F-50: daily signal archive** (#175, capture only) | A new `signal_archive` table, one row per race, signal and day. Start with signals we already store (Kalshi prices, poll averages). Add each ratings source once its terms are checked | Dec 9 |
| 0.6 | **F-04: monitoring** (#193) | Sentry in `api` and `web` with release tags; cookieless analytics (Umami or Plausible) with query strings dropped; an uptime check on the site and `/api/health/ready`; a stale-data alert when ticks or the archive stop arriving | Dec 11 |
| 0.7 | Decide on the Gemini chat (M4) | Recommended: remove it. Whitehall doesn't use it, and it's an open LLM proxy | Dec 11 |

### 5.2 Design tip: make the new tables ready for Phase 1

In Phase 1, `market_ticks` and `signal_archive` become **hypertables**: TimescaleDB tables that are split by time automatically (section 16). Converting a plain table is one SQL call, as long as you build the table the right way now:

- **Every primary key and unique key must include the time column.** For example, key `market_ticks` on `(market_ticker, ts, seq)`, not on an `id` alone.
- **Only add rows, never update them.** A price change or a day's rating is a new row.
- **Index by what you read:** `(market_ticker, ts)` and `(race_id, day)`.
- **Leave out monthly partitions.** TimescaleDB does the splitting in Phase 1.

### 5.3 What changes on Railway

Nothing new on Railway. Two tables, plus outside services for errors, analytics and uptime.

### 5.4 Done when

- [ ] New rows land in `market_ticks` within a minute of a Kalshi price change, and one `signal_archive` row per race and signal appears every day.
- [ ] A thrown test error shows up in Sentry. A test visit shows up in analytics with no query string. Stopping `api` sends an alert.
- [ ] The stale-data alert fires when ticks stop for longer than its threshold.
- [ ] The constitution is filled in, and CI passed is required.

---

## 6. Phase 1: Upgrade the platform

**Dates:** Dec 7 to Jan 4. The database move is done by Jan 4 (PLAN.md §0.5).

**Goal:** Run the same backend code as several small services instead of one big process, and move to Postgres with TimescaleDB, PostGIS and pgvector.

**Why now, before the release.**

- **Scaling.** With everything in one process, `api` can't run a second copy. Two copies would mean two Kalshi sockets and every scheduled job running twice (findings H2 and M9). The release needs `api` to scale.
- **Storage.** The tick table grows fast, and a hypertable keeps it small and quick to chart.
- **Exports.** The `/data` page (F-03) needs nightly CSV and Parquet files.

### 6.1 Step 1.1: a `staging` environment (Dec 7 to 8)

- Add a `staging` environment to the "Mycroft" project, with its own database.
- Every rehearsal in this phase happens there first: the service split, the database move and the restore.
- QA for the release (Phase 3) also runs there.
- PLAN.md lists `staging` as an open question. This file recommends **yes**, because the database move needs a rehearsal.

### 6.2 Step 1.2: split `backend/` into services (Dec 8 to 18)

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

### 6.3 Step 1.3: the new database (Dec 14 to 30; switch in the week of Dec 21)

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

**Safety valve** *(proposed)*. If a restore of the new database isn't proven by **Dec 30**, release on the old database and move after Jan 18. The release doesn't need TimescaleDB to work. It only needs F-20 and F-50 to keep storing.

### 6.4 Step 1.4: hypertables (after the switch, by Jan 4)

| Table | Becomes | Settings |
|---|---|---|
| `market_ticks` (F-20) | Hypertable | Compressed after 7 days. Two continuous aggregates, 1-minute and 1-hour, which the charts read |
| `signal_archive` (F-50) | Hypertable | Small, so no compression yet |
| `market_snapshots` | Hypertable, after a migration adds `captured_hour` to its primary key (today the key is `id` alone) | Compressed after 30 days |
| `result_snapshots` | Stays a plain table for now | Its keys have no time column and it's small. Revisit if replay queries get slow |

A table can become a hypertable only if every primary and unique key includes its time column. That's why section 5.2 builds the new tables that way from the start.

Hypertables, compression policies and continuous aggregates are written as raw SQL inside Prisma migrations. Check that CI's schema drift check accepts them (section 15).

### 6.5 Step 1.5: nightly CSV and Parquet exports (Dec 21 to Jan 4)

- **What:** A `cron-export` job writes each public dataset as CSV and Parquet to a new **`exports` bucket** every night. It also writes a small manifest file listing each dataset with its version, row count and export time.
- **How:** DuckDB's Node package can read Postgres and write both formats, which keeps this job in TypeScript.
- **Each file's header rows** carry the source, licence, credit line and export time, as the Data screen in the prototype shows.
- **Who uses the files:** the `/data` page (F-03), versioned datasets (F-07), and the Python models in Phase 4.

### 6.6 Step 1.6: cache headers on every public GET

- **Public reads** get a `Cache-Control` header, for example `public, max-age=60, s-maxage=300, stale-while-revalidate=600`.
- **Private or per-user responses** get `no-store`.
- **Why:** this is what lets Cloudflare (Phase 3) answer most requests without touching `api`.

### 6.7 Architecture at the end of Phase 1

```mermaid
flowchart LR
    U["Browsers"] --> WEB["web<br/>Whitehall"]
    U --> API["api<br/>2+ copies"]
    EXT["Kalshi, civicAPI,<br/>FEC, FRED, polls"] --> MF["market-feed<br/>exactly 1"]
    EXT --> RI["results-ingestor<br/>election nights"]
    EXT --> CR["cron-* jobs"]
    MF --> RD[("Redis<br/>prices, rate limits")]
    RD --> API
    API --> PG
    MF --> PG
    RI --> PG
    CR --> PG
    WK["workers<br/>pg-boss"] --> PG
    PG[("Postgres 18 + TimescaleDB,<br/>PostGIS, pgvector<br/>main data + polls schema")]
    CR -->|"nightly CSV, Parquet"| EB[("exports bucket")]
    PG -.->|"nightly dump"| BK["db-backup"] --> BB[("db-backups bucket")]
```

### 6.8 Done when

- [ ] `api` runs **2 copies** with **one** Kalshi socket, and live prices reach browsers connected to either copy.
- [ ] No `node-cron` schedule is left inside `api`, and each job runs as its own Railway cron service.
- [ ] Production runs on `timescaledb-ha` with all three extensions, and `db-restore` has restored a dump of it.
- [ ] Ticks land in a compressed hypertable, and a chart reads the 1-hour aggregate.
- [ ] Last night's CSV and Parquet files and the manifest are in the `exports` bucket.
- [ ] CI uses the same database image as production.

---

## 7. Phase 2: Build Whitehall's core screens

**Dates:** Dec 7 to Jan 4, alongside Phase 1.

**Goal:** Build the screens the release needs, in the order PLAN.md §0.4 gives.

**Why it overlaps Phase 1.** Both have to be done by Jan 4. The features read through the API, so they keep working while the services split and the database moves underneath them. To keep the two tracks from colliding:

- **Read through the API, never from a service's memory.** After the split, nothing is shared in memory.
- **Keep table names stable** during the database move, so feature code doesn't change when the database does.
- **Put each view's state in the URL as you build it** (replay time, compared elections, selected place). Share links (#198) are then a small job later, not a rewrite.

### 7.1 Tasks, in order

| Order | Feature | What it is | Builds on | Target |
|---|---|---|---|---|
| 1 | **F-13** Certification updates (#153) | Keep the final-results job running until every state certifies, then mark the 2026 record complete | `certification_events`. Deploy `admin` to Mycroft if certifications are entered by hand | Through December, as states certify |
| 2 | **#137** Past results into the database | Load MIT Election Lab results (President, Senate, House, by county) into `historical_results` | Data that F-11, F-14 and F-17's Past results layer all read | Dec 7 to 9 |
| 3 | **#138** Read APIs | Endpoints for results over time (replay), a two-election diff by county and district (swing), and scorecard inputs (prices and poll averages at set times, against final results) | One read layer for F-10, F-11 and F-12, with tests | Dec 9 to 12 |
| 4 | **F-17** Whitehall map | One real, pannable MapLibre map with the War Room map's 7 layers and 3 geographies, used on every screen | `CODE/src/features/war-room/map/`, the CARTO vector basemap, the prototype's `WhMap.dc.html` | Dec 10 to 17 |
| 5 | **F-10** Election-night replay (#139) | Play, step and scrub Nov 3 to the last call; map, seats, call log and prices move together; gaps stay gaps | #137, #138, the locked record (task 0.3) | Dec 14 to 21 |
| 6 | **F-16** How the count came in | Share counted over time per state and county, times to 50%, 90% and 99%, and the margin shift. A pane inside the replay | F-10, the Nov 3 snapshots, final counts (not `percent_reporting`) | Dec 18 to 23 |
| 7 | **F-11** Swing explorer (#140) | Compare two elections for every county or district: map, table, filters, scatter; place profiles | #137, #138, F-17. Update F-11's spec input first: the prototype compares any two elections from 2018 to 2026, not just against 2024 | Dec 21 to 28 |
| 8 | **F-12** Signal scorecard (#141) | Brier score, races called right, coverage, the cut-off time, biggest misses, calibration | #138, `market_snapshots` and ticks, poll averages, the F-50 archive | Dec 26 to Jan 4 |

```mermaid
flowchart LR
    REC["Locked Nov 3 record<br/>confirmed in Mycroft (0.3)"] --> F10
    P137["#137 past results"] --> P138["#138 read APIs"]
    P138 --> F10["F-10 replay"]
    P138 --> F11["F-11 swing"]
    P138 --> F12["F-12 scorecard"]
    F17["F-17 map"] --> F10
    F17 --> F11
    F10 --> F16["F-16 how the<br/>count came in"]
    P137 --> F11
    F20["F-20 ticks"] --> F12
    F50["F-50 archive"] --> F12
    F13["F-13 certification"] --> F12
```

**Build inside the War Room's app** (section 4.4). Each screen above goes into the same app as the War Room and reuses its map, data hooks and panels. In Phase 3 the race page and the place profile also take over the War Room dossier's panels and the map's intel panel, so leave room for those panes.

### 7.2 Done when

- [ ] Each feature has a spec in `specs/NNN-name/`, merged code behind its flag, and a line in `e2e/tests/pages.spec.ts`.
- [ ] The replay loads in **under 3 seconds** on staging (#145).
- [ ] Every Phase 2 screen works in light and dark, and at phone width.

---

## 8. Phase 3: Whitehall's public release

**Dates:** Jan 4 to Jan 15, 2027. **Release: Friday, Jan 15** (F-09).

**Goal:** Ship Whitehall to the public, safely, on its own domain.

### 8.1 Tasks

| Feature or task | What | Target |
|---|---|---|
| **F-15** CSV export (#143) | A CSV button on every table, carrying the source and the "as of" time | Jan 4 to 6 |
| **F-03** `/data` page (#144) | Downloads and methodology. It reads the export manifest from Phase 1, step 1.5 | Jan 5 to 7 |
| **F-07** Dataset versions, DOI and changelog | Each dataset release gets a version, a DOI and a "cite this" line. A changelog lists every revised number. The DOI may be cut (section 4.3) | Jan 6 to 8 |
| **F-05** Trust pages (#194, #195) | Privacy, terms, attribution, and "report a data error" with no account needed. New `data_error_reports` and `corrections` tables | Jan 6 to 8 |
| **F-09** Release work | Post-election mode (#191); the research rail (#142); the Whitehall name, page metadata and domain (#192); production checks (#145); updates sign-up (#196) | Jan 6 to 11 |
| **War Room merge** (section 4.4) | Whitehall's shell replaces the War Room rail; each War Room screen opens from Whitehall's tab strip; `/war-room/...` links redirect with their query string | Jan 4 to 9 *(proposed)* |
| **Cloudflare** | Point the domain's DNS through Cloudflare. Cache public GETs by their `Cache-Control` headers. Set SSL to "Full (strict)" | Once the domain is chosen; no later than Jan 8 |
| **Security re-check** (#197) | Re-check the Oct 29 security review, including M4 (the Gemini chat) and M5 (login lockout) | Jan 8 to 11 |
| **Code freeze** (#146) | From Monday Jan 11, only fixes merge | Jan 11 |
| **QA** (#146) | Full pass on staging, then production: every screen, light and dark, phone, slow network | Jan 11 to 14 |

**A Cloudflare detail for live prices.** Cloudflare closes a connection that sends nothing for 100 seconds. The SSE price stream must send a small heartbeat at least every 30 seconds.

### 8.2 Architecture at the release

```mermaid
flowchart LR
    U["Visitors"] --> CF["Cloudflare<br/>DNS, CDN cache,<br/>DDoS protection"]
    CF --> WEB["web<br/>Whitehall"]
    CF --> API["api<br/>2+ copies"]
    CF --> EB[("exports bucket<br/>CSV and Parquet<br/>for /data")]
    API --> PG[("Postgres + TimescaleDB,<br/>PostGIS, pgvector")]
    API --> RD[("Redis")]
    BG["market-feed, results-ingestor,<br/>workers, cron-* jobs"] --> PG
    BG --> RD
    MON["Sentry, analytics,<br/>uptime checks"] -.-> WEB
    MON -.-> API
```

### 8.3 Done when

- [ ] Whitehall is served on its own domain through Cloudflare, and the `e2e/` smoke tests pass against production.
- [ ] Sentry shows no new errors and the uptime checks stay green for 48 hours after the release.
- [ ] The security re-check (#197) has no open high or medium findings, or each remaining one is accepted in writing.
- [ ] `/data` offers every listed dataset as CSV and Parquet, each with its version.
- [ ] Every War Room screen opens inside Whitehall's shell, apart from any left at `/war-room/...` under the fallback in section 4.4, and an old `/war-room/...` link lands on the matching Whitehall screen.

---

## 9. Phase 4: The Python model layer

**Dates:** Jan 18 to Feb 26, 2027 (PLAN.md §0.5 says January to February).

**Goal:** Add Python for the statistics TypeScript is weak at, and ship the first model (F-60), without letting two languages drift apart.

**Why Python, and why only here.** Simulations, correlations and statistical models are what Python's libraries are built for. Everything users touch stays in TypeScript. Python only reads inputs and writes versioned results, and the API serves them.

### 9.1 Step 4.1: set up `models/` (Jan 18 to 22)

- [ ] **A uv project** in `models/` (uv installs packages and pins their versions) with ruff, pytest, Polars, DuckDB, NumPy, SciPy and statsmodels. Add the rest only when a model needs them.
- [ ] **A Dockerfile and a CI job** that runs ruff and pytest when files in `models/` change.
- [ ] **A Prisma migration for `model_runs`** and the first `model_*` tables. Python never changes the schema.
- [ ] **Two database roles:** `models_reader` reads inputs, and `models_writer` can write only to `model_*` tables.
- [ ] **Generated shapes:** Zod schemas → JSON Schema → Pydantic models, with a CI check that the generated files are up to date.
- [ ] **A contract test:** CI runs a tiny model job on fixture data and checks that the API's Zod schemas accept its output.
- [ ] **`runs.py`**, the bookkeeping every model shares:
  - start a `model_runs` row
  - save the inputs as a Parquet snapshot in the bucket
  - record the input hash and git commit
  - mark the run succeeded or failed
  - publish it

### 9.2 Step 4.2: F-60, Monte Carlo seats and tipping points (#150), Jan 25 to Feb 26

- **What it does:** thousands of correlated simulations (a shared national swing, plus regional and demographic error) give seat distributions and the tipping-point seats. It fills the tipping-point panels that say "Coming soon" today.
- **Open question for the spec.** #150 says it builds on the forecast model (#149), and that model isn't on Whitehall's list. The spec must name F-60's inputs instead, for example market prices, poll averages and past results.
- **How it runs:** as a Railway cron service, `model-seats`, once a day. The API reads the latest published run, and the page shows the run time, the model version and a link to the method.

### 9.3 Alongside: F-14, the special elections tracker (#176)

- **Due:** before the first 2027 special election it covers.
- **What it is:** a calendar and results page per special election, each margin set against the district's 2024 presidential baseline, and a running overperformance index by party.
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
- [ ] The contract test runs in CI, and a deliberate mismatch makes it fail.
- [ ] Re-running a past run from its saved Parquet inputs gives the same output (with the same random seed).
- [ ] F-14 shows at least one 2027 special against its baseline.

---

## 10. Phase 5: Whitehall after the release

**Dates:** March to June 2027, and on. **Order:** PLAN.md §0.4, row 17.

| Order | Issue | What | Option B pieces it uses |
|---|---|---|---|
| 1 | #198 Share links | Copy-link buttons that reopen a view exactly, and "Download image" with the source and time printed on it | URL state (built in Phase 2); share images drawn on the server with Satori in TypeScript |
| 2 | #177 "What's still out" | An open estimate of the uncounted vote on election nights, never a race call. Done when a backtest on the 2026 snapshots is published | **Python** model with a backtest; the results snapshots hypertable; builds on F-16 |
| 3 | #162 Redistricting tracker | New 2028 maps, each new district's lean recomputed from precinct results, old and new side by side | **PostGIS** shapes with spatial indexes; precinct reallocation in **Python** (GeoPandas, tobler); map tiles as **PMTiles** files in the bucket, served through Cloudflare |
| 4 | #179 "As of" | Show any chart as it stood on a date, with embeds and permanent links | Append-only tables: "as of" means the newest row at or before that time. No new tools |
| 5 | #148, #161 The 2028 map | The 2028 Senate map, retirements, the race universe and early signals | TypeScript and the existing map |
| 6 | Then: #158, #172, #184, #147, #170, #169 and #171, #174 | The turnout layer, the 2028 primary tracker, streamer mode, comparison mode, "places like this", governors, legislatures and precincts, and the weekly brief | #170 uses **Python** (scikit-learn clustering); #171 uses PostGIS. The rest is TypeScript |

**Not before Phase 6:** anything that needs accounts or the public API, because they're part of the suite.

**Finish the War Room merge, then rename the code** *(proposed)*. Early in Phase 5, once the release is stable:

1. Redraw the War Room screens that moved over as they were (section 4.4) in Whitehall's look, and move any the fallback left at `/war-room/...`.
2. Delete the War Room shell and its styles.
3. Change the code's `war-room` names (folders, routes, flags). A rename during December's two tracks would cause merge conflicts in every open branch.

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
    T0["F-20 ticks, F-50 archive"] --> HT["Hypertables (1.4)"]
    T0 --> F12["F-12 scorecard"]
    ST["staging (1.1)"] --> DB["Database move (1.3)"]
    BK["Backup and restore updated<br/>for TimescaleDB"] --> DB
    DB --> HT
    SPLIT["Service split + Redis (1.2)"] --> SCALE["api with 2+ copies"]
    EXP["Nightly exports (1.5)"] --> F03["F-03 /data"]
    F03 --> F07["F-07 versions, DOI"]
    REC["Nov 3 record confirmed (0.3)"] --> F10["F-10 replay"]
    F10 --> F16["F-16 count"]
    F16 --> S177["#177 still out"]
    DOM["Domain chosen (#192)"] --> CFL["Cloudflare"]
    CFL --> REL["F-09 release, Jan 15"]
    SCALE --> REL
    F03 --> REL
    F10 --> REL
    WRM["War Room merge:<br/>shell and redirects (4.4)"] --> REL
    REL --> PYL["Python layer (4.1)"]
    PYL --> F60["F-60 seats"]
    PYL --> S177
    REL --> SUITE["Phase 6 suite"]
```

---

## 13. Rough monthly cost by phase

Rough ranges, outside election nights, at Railway's listed prices. They're worked out from the tech stack review §8.6. Railway bills actual use, so check the usage page after each phase.

| At the end of | What's running | Rough monthly cost |
|---|---|---|
| Today | `web`, one `api`, two Postgres databases, backups | Check the Railway usage page; this is the baseline |
| Phase 0 | The same, plus free tiers of Sentry, analytics and uptime | About the same as today |
| Phase 1 | `api` ×2, `market-feed`, `workers`, cron jobs, Redis, one larger Postgres, the exports bucket | About **$60 to $140** |
| Phase 3 | The same, behind Cloudflare's free plan, which cuts egress | About **$60 to $140** |
| Phase 4 | Adds short daily Python runs | Adds **$2 to $10** |
| Phase 6 | Adds the hub, the MCP server and more apps | About **$65 to $150**, plus Anthropic usage for AI features |

Election nights add a few extra `api` copies for a few hours.

---

## 14. Decisions needed, and by when

Recommended answers are in **bold**.

| # | Decision | Needed by | Blocks | Recommendation |
|---|---|---|---|---|
| 1 | Is the Nov 3 record in Mycroft's `Postgres`? | Dec 7 | F-10 | **Check now (task 0.3); restore it if missing** |
| 2 | Add a `staging` environment? | Dec 7 | The database move, QA | **Yes** |
| 3 | Which ratings and models go into the archive (F-50)? | Dec 9 | F-50, F-12 | **Start with the prices and poll averages we store; add each rating source after its terms are checked** |
| 4 | Remove the anonymous Gemini chat (M4)? | Dec 11 (Jan 11 at the latest) | #197 | **Remove it** |
| 5 | The `timescaledb-ha` image tag | Dec 14 | The database move | **A pinned tag on Postgres 18 that lists TimescaleDB, PostGIS and pgvector** |
| 6 | The scorecard's cut-off time | Dec 18 | F-12 | The prototype uses **6:00 PM ET on Nov 3**; confirm it |
| 7 | The domain | **Dec 18** *(proposed)* | Cloudflare, F-09 | Choose early: DNS, SSL and Cloudflare need a few days of slack |
| 8 | Where DOIs are registered | Jan 4 | F-07 | **Zenodo**, as proposed; if it isn't set up, cut the DOI first |
| 9 | When the code's `war-room` names change | Jan 18 | Nothing before the release | **After the release, early in Phase 5** |
| 10 | Which War Room screens move into Whitehall for the release, and which move as they are (section 4.4) | Jan 4 | F-09 | **All of them under Whitehall's shell; Signals, the simulator and News as they are; Early vote hidden until the next general election** |

---

## 15. Risks across the phases

| Risk | Phase | What to do |
|---|---|---|
| **One developer runs two tracks in December** (platform and features) | 1, 2 | Keep each step to its "done when". Use the safety valve (section 6.3). Cut in the section 4.3 order, never from the never-cut list |
| **The database move loses or changes data** | 1 | Rehearse on staging. Compare row counts per table. Keep the old databases read-only for two weeks |
| **A TimescaleDB dump doesn't restore** | 1 | Use pre and post restore steps, no `pg_restore -j`, and the same image everywhere, including CI and `db-restore` |
| **CI's schema drift check fails on hypertables or aggregates** | 1 | They're raw SQL inside migrations. Run the drift check on staging's first hypertable migration before merging it |
| **Railway cron runs in UTC** | 1 | Convert every New York schedule, and check them again after daylight saving time changes (Mar 14 and Nov 7, 2027) |
| **Cloudflare drops the live price stream** | 3 | Send an SSE heartbeat at least every 30 seconds, and bypass the cache on the stream's path |
| **Tick storage grows faster than planned** | 0 to 1 | Check size weekly. Compress after 7 days. Alert past 70% of the volume |
| **Two languages slow things down** | 4 | Python only for models. One CI pipeline. The contract test catches drift between the two sides |
| **The War Room merge adds work to a tight release** | 2, 3 | In Phase 3, move screens and switch tokens only; redraw in Phase 5. Keep each screen's tests passing as it moves. Use the fallback in section 4.4 |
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
