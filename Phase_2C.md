# Phase 2C: Whitehall as a 2028 forecasting tool

Written Dec 21, 2026. **The direction was decided on Dec 21** (`PLAN.md` section 0.2): Whitehall forecasts 2028 as well as analysing 2026. The features, their order and their dates here are still **proposed**. **The models themselves were built on Dec 26** (F-80 to F-84, F-89, F-90 and F-100, `specs/022-forecast-models/`, `models/README.md`); no screen shows them yet.

**Clickable prototype:** [Mycroft Whitehall 2028 forecast prototype](https://claude.ai/artifact/QkV54n7swuVwcvFjceEg7G). It shows these features in Whitehall's own look, with invented data. It is private until shared from the page's Share menu. Its screens are listed in section 4.6, and its sources are in `docs/prototypes/whitehall-forecast/`.

**What this file is.** Whitehall was planned as an election *analysis* tool: what happened in 2026 and why. This file adds the second half: features that let people *forecast* 2028, using our own model, their own assumptions, and every public signal side by side. It first lists what we have, then the new features, then an order to build them in.

**How this file fits with the others**

| File | What it holds |
|---|---|
| `PLAN.md` section 0 | The decisions and the feature list. **If this file and PLAN.md disagree, PLAN.md wins** until it is updated |
| `Phase_dev.md` | The build phases 0 to 6. Phase 2C is its section 10.1. In its terms, 2C starts when Phase 4 (the Python model layer, March to April 2027) ends and runs beside Phase 5 |
| `docs/plans/phase-2c-implementation.md` | How these features get built, in what order, and what has started |
| `docs/plans/polling-data.md` | The polls pipeline we already built |
| `docs/plans/phase-1b-national-polls.md` | Phase 1B (proposed): national polls from VoteHub, including 2028 primary polls. The forecast's first polling input |
| **This file** | The forecasting features, what they build on, and a proposed order |

**One change of direction, confirmed Dec 21.** `PLAN.md` section 4.13 says to keep the forecast model (#149) "simple and transparent, as one scored signal among many", because forecasting is crowded and a new model has no track record until 2028. This file gives forecasting a much bigger place. It keeps the reasoning, though: our edge is not a cleverer model. It is that our forecast is **open, reproducible, and scored in public next to everyone else's**, on a scorecard we already planned. Section 3 turns that into rules.

---

## Contents

1. [What we have so far](#1-what-we-have-so-far)
2. [What that gives a forecast](#2-what-that-gives-a-forecast)
3. [Rules for forecasting](#3-rules-for-forecasting)
4. [The new features](#4-the-new-features)
5. [Proposed order](#5-proposed-order)
6. [What blocks what](#6-what-blocks-what)
7. [What not to build](#7-what-not-to-build)
8. [Decisions needed](#8-decisions-needed)
9. [Risks](#9-risks)

---

## 1. What we have so far

Checked against `Mycroft_post_election_branch` on Dec 21, after Phase 2 was merged and deployed (`PLAN.md` section 0.3, `Phase_dev.md` section 7.5).

### 1.1 Built and live: the analysis tool

Phase 2 shipped a working Whitehall on Dec 20 (specs 001 to 010 in `specs/`). It is the live home page.

| Tab or area | What it does | Spec or code |
|---|---|---|
| **The result** (home) | The 2026 House and Senate result, count status, certification, post-election mode | Spec 009, F-13 (spec 007) |
| **Replay** | Election night 2026, scrubbed minute by minute, and how the count came in (F-10, F-16) | Spec 008 |
| **Compare** and **Places** | Any two elections compared by county and district (F-11), and a profile for every place | Spec 005 |
| **Map** | One map with every layer and geography, used on every screen (F-17) | Spec 004 |
| **Races** | A page per race and the list of all 470 | Spec 010 |
| **Scorecard** | Market prices and poll averages scored against the 2026 results (F-12) | Spec 006 |
| **Signals**, **Election night** | The War Room's signal and night screens, moved into Whitehall's shell | Spec 003, `Phase_dev.md` section 4.4 |
| **Past results** | President by state and county **2000 to 2024**; Senate by state and House by district **1976 to 2024** (#137) | Spec 001, `historical_results` |
| **Read APIs** | Replay, compare, places, scorecard (#138) | Spec 002, `docs/plans/phase-2-contracts.md` |
| **The 2026 record** | The locked Nov 3 record, confirmed in Mycroft's database | `docs/plans/lock-2026-record.md` |

Built earlier and still running underneath:

| Area | What exists | Where |
|---|---|---|
| **Polls** | VoteHub race polls synced every 3 hours, race matching, a review queue, the versioned average `polls-avg-v1`. Approval and the generic ballot are fetched live, not stored | `backend/src/services/polls` |
| **Market prices** | Kalshi catalog, live feed, hourly snapshots, settlements. All 929 tracked markets have settled | `backend/src/services/kalshi` |
| **Money** | FEC candidates, committees, receipts, spending, outside spending | `fec-api.service.ts`, `outside-spending` |
| **Context data** | FRED economic indicators, ACS demographics, gas prices, tariff exposure, early vote, news | `fred`, `census`, `fuel`, `tariff`, `early-vote`, `news` |
| **Simulators** | A vote-swing simulator for the presidential map (electoral votes, state and county edits) and for the midterms, with a forecast saved in the browser | `CODE/src/features/simulator` |
| **Operations** | Nightly verified backups, the CI merge gate, `admin` deployed | `ops`, `.github`, `e2e` |

### 1.2 Planned, not built yet

| ID | Feature | Planned for |
|---|---|---|
| F-20, F-50, F-04 | Market price ticks, the daily signal archive, and monitoring | Built and merged Dec 21 |
| — | Phase 1: run cheaply, Google sign-in before Whitehall opens | Built and merged Dec 21; sign-in is off until the owner sets it up |
| — | **Phase 1B (proposed): national polls.** Store approval, favorability, the generic ballot and the 2028 primary polls; feed the archive; show approval on the home page | Jan 4 to 15 |
| F-15, F-03, F-07, F-05 | CSV export, the `/data` page, dataset versions, trust pages | Mid-February |
| F-09 | **The public release** | Feb 26, 2027 |
| F-60, F-14 | Monte Carlo seats and tipping points (the first Python model); the special elections tracker | March to early April 2027 |

### 1.3 Already in the backlog and useful for forecasting

#149 forecast model, #148 and #161 the 2028 map and race universe, #172 the 2028 primary tracker, #160 scenario studio, #162 redistricting tracker, #177 "what's still out", #158 turnout layer, #167 divergence watch, #174 weekly brief, #179 "as of" and embeds, #180 forecasting league, #198 share links.

Section 4 pulls these forward where a forecast needs them, and says so.

---

## 2. What that gives a forecast

Most of a forecast's inputs are things we already collect or have scheduled. The missing piece is the model that joins them.

| A forecast needs | We have | Gap |
|---|---|---|
| Polls | The VoteHub sync and `polls-avg-v1`. Phase 1B would store national and 2028 primary polls | 2028 general-election polls by state, matched to states not races. **The owner has a design for this; see F-80** |
| Fundamentals: how each place usually votes | Past results, already loaded (Senate and House from 1976, president from 2000; older presidential results are spec 019); the compare screen's two-election diffs | A partisan lean per state and district (F-81) |
| The national environment | Approval and favorability on the home page (Phase 1B); the special elections index (F-14) | One combined, versioned estimate (F-82) |
| The economy | FRED indicators | A fixed, published way to use them (F-81) |
| Correlated uncertainty | F-60's simulation engine (shared national swing, regional and demographic error) | Extending it from seats to electoral votes (F-83) |
| Places that move together | ACS demographics by county and district | Similarity between states (F-83; shares work with #170) |
| Something to compare against | Kalshi prices; ratings and other models in the F-50 archive | A page that puts them side by side (F-88) |
| Proof it works | The scorecard (F-12, live) and the archive (F-50) | Backtests and a live record (F-89) |
| A way for users to try their own ideas | The two simulators and saved forecasts | Conditional scenarios and paths (F-85, F-86) |
| Markets to compare with | Kalshi feed and settlements; every 2026 market has settled | 2028 markets to follow as they list, so F-20 has something to record |

---

## 3. Rules for forecasting

These apply the principles in `PLAN.md` section 1 to forecasts. They belong in the constitution once it is written.

1. **A forecast is a labelled estimate.** Every forecast number shows the model name, version, run time and a link to the method. It is never shown as a result or a call.
2. **Forecast numbers come from code, not AI.** AI may explain a change with citations. It never produces or adjusts a probability.
3. **Market prices are still not forecasts.** They sit beside ours with their own label. They can be an input only as a separately labelled model variant (F-87), never blended in silently.
4. **Every published forecast is frozen and archived.** A run is never edited after it is published. Our own forecast goes into the daily signal archive (F-50) like anyone else's, so we can't quietly rewrite our record.
5. **We score ourselves in public.** Our model is one row on the scorecard, under the same rules as markets, polls and ratings. If it loses, the page says so.
6. **Backtests are honest.** A backtest uses only data that existed on the date it pretends to be. The page says which elections the model was tuned on and which it had never seen.
7. **Uncertainty is always shown.** A range or a distribution, not just a point. "Too little data to forecast" is its own state, never a 50%.
8. **Every run can be reproduced.** The inputs are saved, and the same inputs and seed give the same output (already a Phase 4 "done when" test).
9. **No vote intentions.** A user's pick or scenario is a prediction of the result. We never ask for, infer or store how anyone will vote.
10. **The same treatment for every party and candidate.** One method, one set of inputs, no hand adjustments for a named candidate.

---

## 4. The new features

IDs F-80 to F-99 are proposed and not yet in the Spec Kit inputs (`06-features.md`). Each would get its own `/speckit-specify` run. Effort: S is days, M is one to two weeks, L is more.

### 4.0 One app, two views

Whitehall's app bar gets one switch with two options (added Dec 21, at the owner's request):

- **2028 forecast.** The forecasting tabs in this file: the forecast, scenarios, your own map, paths, the signal board, the track record, the 2028 hub, primaries and election night.
- **Historical election analysis.** Everything built so far: the result, the replay, compare, places, the map, races and the scorecard, over the elections from 1976 to 2026.

The two views share the shell, the map and the find box, so a state or district opens in either. Each view has its own tab strip and its own status line: the forecast's shows the model run, the historical one's shows the record.

### 4.1 Group A: the forecast itself

| ID | Feature | What it does | Builds on | Effort |
|---|---|---|---|---|
| **F-80** | **Polls for 2028** | The polling side of the forecast: presidential state and national polls, primary polls, and how they enter the model. **Left to the owner's design.** Phase 1B is its first step. This file only fixes what the model needs back from it: for each state or race and each day, an average, its spread, the number of polls, and a "no public polling" state | Phase 1B, `backend/src/services/polls`, `polls-avg-v1` | Owner's design |
| **F-81** | **Fundamentals baseline ("the lean")** | A partisan lean for every state and congressional district: how far it votes from the nation, from the last few elections weighted by recency, with incumbency and open seats. Plus a published national prior from a short list of indicators (presidential approval, the economy from FRED, time in office). This is the forecast when there are no polls, which is most of 2027 | Past results 1976 to 2024 (spec 001), the compare API (spec 002), FRED | M |
| **F-82** | **National environment tracker** | One versioned daily estimate of the national mood, with its parts shown separately: the national poll series, the generic ballot, presidential approval, and the special elections overperformance index. A chart over time, with each part's own line | Phase 1B's stored national polls, F-14 | S to M |
| **F-83** | **2028 presidential forecast** | Thousands of simulated elections per run. For every state: win probability and a margin range. For the nation: the electoral vote distribution, the chance each party reaches 270, the tipping-point state, and the chance the popular vote and the Electoral College split. It handles Maine's and Nebraska's district votes. States move together through national, regional and demographic error | F-60's engine, F-80, F-81, F-82 | L |
| **F-84** | **2028 Senate and House forecast** | The same engine for the Senate seats up in 2028 and all 435 House seats: per-race probabilities, seat distributions, chance of control. This is #149 and F-60 pointed at 2028. House districts follow the redistricting tracker, so a redrawn district gets a recomputed lean | F-60, F-81, #162 | M after F-83 |
| **F-90** | **Forecast over time, and why it moved** | The forecast's history as a stepped line per state and race. For any two dates, a breakdown computed by the model of how much each input moved the number ("new polls +1.2, national environment −0.4, time passing +0.1"). An optional AI note may link the move to cited news; the numbers stay code | F-83, `model_runs`, #179 "as of" | M |

**The forecast page.** One screen, in the prototype's style: the map (a new Forecast layer on F-17), the electoral vote histogram, a state table sorted by how close each is to the tipping point, and the status line with model version and run time. Governors can join F-84 later; 2028 has few governor races and no FEC data to match candidates.

### 4.2 Group B: make your own forecast

These are where an analyst spends time. They need nothing stored about the user on our side beyond the Google sign-in planned for Phase 1: state lives in the URL, as Phase 2's screens already do, or in the browser.

| ID | Feature | What it does | Builds on | Effort |
|---|---|---|---|---|
| **F-85** | **Scenario studio for 2028** | Conditional forecasts: fix an outcome ("party A wins Pennsylvania", "national margin is +3", "turnout among under-30s rises 5 points") and see every other state and the totals update. It works by filtering and reweighting the saved simulations, so it answers instantly and stays consistent with the model. Replaces the "what if" use of today's swing simulator | The simulators in `CODE/src/features/simulator`, F-83, #160 | M |
| **F-86** | **Paths to 270** | Every winning combination of the competitive states for each party, ranked by likelihood: which states are must-wins, the cheapest path, what losing one state does to the rest. The Senate version shows paths to a majority | F-83 | S to M |
| **F-87** | **Model dials** | Run named variants of the model side by side: polls only, fundamentals only, polls plus fundamentals (the default), and one that includes market prices as an input. Each is a labelled variant, each is scored separately. It shows users how much each ingredient matters, and it keeps rule 3 honest | F-83 | S after F-83 |
| **F-91** | **"Polls could be wrong" view** | Rerun the map assuming a polling miss the size and direction of a past year (2016, 2020, 2022, 2024, 2026), or a uniform miss the user sets. Shows which states flip. Needs historical polls and results; see section 8 for the source question | F-80, F-83, #137 | M |
| **F-92** | **My forecast, scored** | Save a full map as a dated prediction in the browser. After each scored election (2027 specials and governors, then 2028) it is scored against the result and against the model and markets. The browser-only version of the forecasting league (#180). A leaderboard needs picks stored per user, so it waits for the suite's accounts | The saved forecast in `savedForecast.ts`, F-12 | S to M |
| **F-99** | **Fill in the map yourself** | A blank 2028 map the user paints by hand, in three modes. **Each party's nomination, state by state:** pick who wins each state's Democratic primary and each state's Republican primary, with a running count of states and estimated delegates against the majority needed; states that have voted start filled in with their results. **The general election:** call each state (and the Maine and Nebraska districts) for either nominee or leave it a toss-up, with the electoral count against 270. The general map is then compared with the forecast: where the user differs from the favourite, how many simulations match their close calls, and one click to open the calls as a scenario (F-85). Any map can be saved and scored (F-92) and lives in a link. It replaces the electoral map in today's simulator | `CODE/src/features/simulator`, the map (spec 004), F-95 for candidates and delegate rules, F-83 for the comparison | M |

### 4.3 Group C: forecasts compared and scored

| ID | Feature | What it does | Builds on | Effort |
|---|---|---|---|---|
| **F-88** | **Signal board** | For every 2028 state and race, one row with each signal in its own column: our forecast, the poll average, the market price, each public rating, and other public models where their terms allow. A filter for "where they disagree most". This is the Whitehall part of the divergence watch (#167) | F-50 archive, F-83, Kalshi and a second venue (#178) | M |
| **F-89** | **Track record: backtests and live scoring** | Two parts. **Backtests:** the model run as it would have stood before 2018, 2020, 2022, 2024 and 2026, with Brier score and calibration per year, and the tuned-on and never-seen years marked. The fundamentals alone can be tested much further back, because past results are loaded from 1976. **Live record:** every 2027 special election and the November 2027 races forecast in advance, frozen, and scored on the scorecard. By 2028 the model has a public record instead of a promise | F-12, F-14, F-50, the Phase 4 `runs.py` bookkeeping | L |
| **F-93** | **Forecast downloads and embeds** | Every published run as CSV and Parquet on `/data`, with version and DOI like the other datasets. Each forecast chart embeddable with its source line and run time, and shareable as an image | F-03, F-07, #179, #198 | S |

### 4.4 Group D: the road to 2028

A forecast needs a place to live between now and the first votes. These are mostly tracking pages; several are backlog items pulled forward.

| ID | Feature | What it does | Builds on | Effort |
|---|---|---|---|---|
| **F-94** | **2028 hub** | The landing page for the cycle: the presidential map, the Senate seats up and retirements (#148), every race in the universe (#161), a calendar of filing deadlines, primaries and conventions, and the countdown the shell used to show for Nov 3 | #148, #161, `Deadline` table | M |
| **F-95** | **Primary tracker and delegate math** | Who is running (kept in the admin dashboard, with FEC filings as suggestions; the FEC sync itself covers only House and Senate), money raised, primary polls, the calendar and each party's delegate rules. Once voting starts: delegates won, delegates left, and a delegate simulator ("what share does a candidate need from here"). A delegate *forecast* comes last and only if the tracker is solid. This is #172, started earlier because candidates file in 2027 | FEC sync, F-80, #172 | M, then L for the forecast |
| **F-96** | **The changing electorate** | What has changed in each state and county since 2024: population and migration, age, education and race from the newest ACS, voter registration by party where states publish it, and turnout by group (#158). On the map as layers, and available to the scenario studio as starting points | ACS demographics, #158, F-17 | M |
| — | **Redistricting tracker** (#162) | Already in Phase 5. A House forecast for 2028 is wrong without it, so it moves ahead of F-84 | PostGIS, Python | L (planned) |
| — | **Weekly 2028 brief** (#174) | Already in the backlog. With a forecast it has a spine: what moved this week, and why (F-90) | F-90, the updates sign-up (#196) | S |

### 4.5 Group E: election night 2028

| ID | Feature | What it does | Builds on | Effort |
|---|---|---|---|---|
| — | **"What's still out"** (#177) | Already in Phase 5: an open estimate of the uncounted vote, never a race call. Backtested on our 2026 snapshots | F-16, the results hypertable | L (planned) |
| **F-97** | **Live forecast on the night** | As results arrive, the pre-election forecast updates: counted places are fixed, and uncounted places shift by how similar counted places have moved. Shown as a range that narrows, beside the market price and the calls. An estimate, never a call, and it can be switched off with a flag | #177, F-83, `results-ingestor` | L |
| **F-98** | **When will we know** | Before the night: for each state, when its count is likely to reach 50%, 90% and 99%, from 2024 and 2026 timing and each state's counting rules. On the night: the same clocks against reality. Almost free once F-16 exists | F-16 | S |

### 4.6 See it: the clickable prototype

[Mycroft Whitehall 2028 forecast prototype](https://claude.ai/artifact/QkV54n7swuVwcvFjceEg7G). Press Play on the first artboard. The **View** menu in the app bar switches between **2028 forecast** and **Historical election analysis** (section 4.0), so you can see both halves of Whitehall in one app. Every figure is invented, and nominees and candidates are shown by party and role.

| Tab | Features | What to try |
|---|---|---|
| Forecast | F-83, F-87, F-90 | Switch the model variant. Select a state on the map. Drag the two date sliders under "why it moved" |
| Scenarios | F-85, F-91, F-92 | Call a state for either side, shift the country, pick a past polling miss, then "Save as my forecast" |
| Your map | F-99 | Switch between the Democratic nomination, the Republican nomination and the general election. Pick a brush and select states on the map or in the grid; try "Fill the rest from the forecast" and then flip a state |
| Paths to 270 | F-86 | Switch sides and read the must-win table |
| Signal board | F-88 | Filter to "where they disagree most" and select a state |
| Track record | F-89, F-93 | "Misses only", and the live calibration chart that is withheld for too few races |
| 2028 hub | F-94, F-82, F-96 | Switch the parts of the national environment on and off; switch Senate, House and governors |
| Primaries | F-95 | Pick a candidate and drag the share of remaining delegates |
| Election night | F-97, F-98, #177 | Scrub the night from 6 PM to 2 AM |

Not drawn: the polling integration (F-80), the method page for the lean (F-81), and the Senate and House forecast (F-84) beyond a placeholder. The numbers come from a small mock simulation in the prototype, which is a stand-in for the real model and not a design for it. More in `docs/prototypes/whitehall-forecast/README.md`.

---

## 5. Proposed order

The stages follow one idea: **publish early, freeze, and get scored before 2028**, so the model arrives at the presidential year with a record. No stage starts before the Feb 26 release and Phase 4's `models/` setup.

| Stage | When (proposed) | Goal | Features |
|---|---|---|---|
| **2C.0** Capture | Now to January | Don't lose inputs we can't backfill | F-20 and F-50 (due Dec 29) and Phase 1B. Add to the archive's list: 2028 markets as they open, ratings, and later our own forecast |
| **2C.1** Foundations | Mid-April to June 2027, after F-60 | A fundamentals-only forecast and a place to put it | F-81, F-82, F-94, the first half of F-89 (backtests), F-93, and F-99's general election map (it needs only the map; the comparison with the forecast joins it in 2C.2) |
| **2C.2** First public forecast | July to September 2027 | The presidential forecast, public and frozen daily | F-80 (owner's design), F-83, F-90, F-86, F-88 |
| **2C.3** Get scored | October to December 2027 | A live record on real elections; tools for users | F-89 live scoring on the November 2027 races, F-85, F-87, F-92, F-95 tracker, F-99's nomination maps, #174 |
| **2C.4** The full cycle | January to August 2028 | Everything down the ballot, through the primaries | F-84 (after #162), F-91, F-96, F-95 delegate math |
| **2C.5** Election night | By September 2028, with a full rehearsal | The night itself | #177, F-97, F-98, streamer mode (#184) |

**If time runs short, cut from the bottom of this list:** F-97, the delegate forecast in F-95, F-96, F-91, F-87, F-92. **Never cut:** F-83, F-89 and rule 4 (freeze and archive). A forecast without a track record is the thing section 4.13 warned about.

**This overlaps Phase 5.** `Phase_dev.md` puts Whitehall's backlog in mid-April to July 2027. Stage 2C.1 runs in the same months, so the two need one order between them. Three backlog items are on the forecast's path and would go first: #162 (redistricting), #148 and #161 (the 2028 map and race universe), and #177 ("what's still out").

```mermaid
gantt
    title Phase 2C stages (proposed)
    dateFormat YYYY-MM-DD
    axisFormat %b %y
    section Before 2C
    Phases 0, 1 and 1B                :p1, 2026-12-24, 2027-01-15
    Release (Phase 3)                 :p3, 2027-02-08, 2027-02-26
    Python layer and F-60 (Phase 4)   :p4, 2027-03-01, 2027-04-09
    section 2C
    2C.1 Foundations               :c1, 2027-04-12, 2027-06-30
    2C.2 First public forecast     :c2, 2027-07-01, 2027-09-30
    2C.3 Get scored                :c3, 2027-10-01, 2027-12-31
    2C.4 The full cycle            :c4, 2028-01-03, 2028-08-31
    2C.5 Election night            :c5, 2028-06-01, 2028-11-07
```

---

## 6. What blocks what

```mermaid
flowchart LR
    P137["#137 past results"] --> F81["F-81 lean"]
    F14["F-14 specials"] --> F82["F-82 national<br/>environment"]
    F80["F-80 polls for 2028<br/>(owner's design)"] --> F83
    F60["F-60 simulation engine"] --> F83["F-83 presidential<br/>forecast"]
    F81 --> F83
    F82 --> F83
    F83 --> F84["F-84 Senate and House"]
    R162["#162 redistricting"] --> F84
    F83 --> F85["F-85 scenarios"]
    F83 --> F86["F-86 paths to 270"]
    F83 --> F87["F-87 model dials"]
    F83 --> F90["F-90 why it moved"]
    F50["F-50 archive"] --> F88["F-88 signal board"]
    F83 --> F88
    F12["F-12 scorecard"] --> F89["F-89 track record"]
    F50 --> F89
    F83 --> F89
    F16["F-16 count timing"] --> F98["F-98 when will we know"]
    F16 --> W177["#177 what's still out"]
    W177 --> F97["F-97 live forecast"]
    F83 --> F97
```

**The tech stack doesn't change.** All of this is Option B as accepted: models in Python under `models/`, writing only `model_*` tables with a `model_runs` row per run; everything users touch in TypeScript; scenario filtering (F-85) done in the API or the browser over a published sample of simulations. Probabilistic libraries (for example PyMC or NumPyro) are added to `models/` only if F-83's spec shows NumPy and SciPy aren't enough.

---

## 7. What not to build

- **Our own pollster ratings.** Others do it well and it takes years of data. Use simple, published weights (sample size, recency, one poll per pollster), as `polls-avg-v1` already does.
- **A black box.** No model whose output we can't explain input by input (F-90 depends on this).
- **Hand adjustments.** No "expert tweak" to a state or a candidate. If the model is wrong, change the method, version it, and say so.
- **Picks that look like votes.** No "who are you voting for" prompt anywhere near F-92.
- **Anything that stores data per user** before the suite's accounts (Phase 6): leaderboards, saved workspaces on the server, alerts by email beyond the updates sign-up. The Google sign-in planned for Phase 1 only opens the door; it stores no picks.
- **Betting features.** No odds-to-payout tools, no trade suggestions. Market prices stay a signal to compare against.
- **A forecast for other countries or other apps.** Whitehall only.

---

## 8. Decisions needed

| # | Decision | Needed by |
|---|---|---|
| 1 | ~~Confirm the change of direction.~~ **Decided Dec 21:** forecasting is a headline of Whitehall. `PLAN.md` sections 0.1, 0.2 and 0.4 and `Phase_dev.md` section 10.1 carry it | Done |
| 2 | **F-80:** the owner's polling design, and what it returns to the model (section 4.1) | Before F-83's spec |
| 3 | **Historical polls for backtests and F-91.** VoteHub's polls and averages start in January 2025 (`phase-1b-national-polls.md`), so they don't cover 2018 to 2024. The FiveThirtyEight archive is frozen at March 2025 but covers those years; its terms need checking. Without historical polls, backtests can cover fundamentals only | Before F-89 |
| 4 | **Which outside models and ratings appear on the signal board,** and under what terms. Already an open question for F-50 | Now, because the archive can't be backfilled |
| 5 | **Accuracy by time horizon.** The scorecard by horizon (90, 30, 7 and 1 days out) was rejected on Nov 26. A forecast's backtest naturally reports how accuracy improves as the election nears. Decide whether that rejection stands for F-89 | Before F-89's spec |
| 6 | **When the first forecast goes public.** This file proposes July 2027, fundamentals-led. Earlier means a longer record but wider, less useful ranges | Spring 2027 |
| 9 | **One order for Phase 5 and stage 2C.1,** which share mid-April to June 2027 (section 5) | Before April 2027 |
| 10 | **Who sees the forecast before it is public.** Whitehall is for one user until the release, and visitors will sign in with Google. Which forecast pages stay open without signing in is part of the same open question in `PLAN.md` section 0.2 | Before 2C.2 |
| 7 | **Does the default model use market prices?** This file says no (rule 3); they appear only in a labelled variant (F-87) | Before F-83's spec |
| 8 | **The name.** "Whitehall" for both analysis and forecast, or a named forecast inside it | Before 2C.2 |

---

## 9. Risks

| Risk | What we do about it |
|---|---|
| **A crowded field.** Established forecasters have years of record and audience | Don't compete on the headline number. Compete on openness (F-90, F-93), tools (F-85, F-86) and the public scorecard (F-88, F-89) |
| **The model is badly wrong in public** | Wide, honest ranges early; frozen runs; a visible method and changelog. Being scored is the product, including when we lose |
| **Over-fitting the backtest.** Few presidential elections exist to tune on | Keep the model small; hold out years; mark tuned-on years on the page (rule 6) |
| **Too few polls in 2027** | F-81 and F-82 carry the forecast until polls arrive; "too little data" is a state, not a guess |
| **VoteHub is a beta that already moved once** (Dec 18) | Phase 1B's rules carry over: keep the raw records, show the newest poll's date, say when the source is unavailable. The forecast then runs on the polls it holds, marked as not updated |
| **Mid-decade redistricting** changes House districts late | #162 before F-84; the House forecast shows which map each district uses |
| **This pulls time from the Feb 26 release** | Nothing in 2C starts before the release and Phase 4. Only 2C.0 is now, and it is work already planned |
| **Scope creep past Whitehall** | Every 2C feature is a Whitehall screen. Anything needing accounts or the public API waits for Phase 6 |
