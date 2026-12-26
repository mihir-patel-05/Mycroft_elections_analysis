# Phase 2C: how we build the 2028 forecast

**Status:** proposed on Dec 21, 2026. **The parts that need no forecast were built the same day, at the owner's request** (section 10); they aren't deployed yet. The Python models were built on Dec 26 (steps B4 and B5, and the model half of C2 to C4; `specs/022-forecast-models/`). They have no API or page yet. `Phase_2C.md` says *what* the features are; this file says *how* and *in what order* to build them. Where they differ, the difference is marked **(change)** and needs the owner's yes. `PLAN.md` wins over both.

## 1. The short version

Users come to do three things. The presidential race is the main one.

1. **Pick the nominees** for each party, either directly or by filling in the primaries state by state.
2. **See how that matchup performs** in November: the map, the electoral votes, and how sure we are.
3. **Forecast the rest:** call states themselves, and see the Senate and the House move with it.

Four choices shape the plan:

- **One set of simulations feeds everything.** Each model run simulates the presidency, the Senate and the House together. Matchups, scenarios, paths and "which chamber goes with which president" are all read from that one run, so no two screens can disagree.
- **Nominee matchups become their own feature, F-100 (change).** `Phase_2C.md` lets users pick primary winners (F-99) but never says how a chosen pair changes the general election. Section 4 does.
- **The Senate forecast ships before the House (change).** `Phase_2C.md` holds both until the redistricting tracker (#162) is done. Only the House needs it.
- **The user's own map comes first, the model second.** The map needs no model, and most of its logic already exists in the simulator.

## 2. What I found that changes the plan

Checked on Dec 21 against the code, the past-results files, and the public VoteHub and Kalshi APIs.

| # | Finding | What it means |
|---|---|---|
| 1 | **Our presidential results start in 2000, not 1976.** `CODE/public/data/past-results/` has seven presidential elections. Only the Senate and House go back to 1976, though `Phase_2C.md` sections 1.1 and 2 say all three do | Seven elections are too few to test a model on. Import an older state-level presidential dataset first (step B1) |
| 2 | **We have no presidential results by House district.** `electoralVotes.ts` says so, and it hand-lists the Maine and Nebraska exceptions | A House lean built only on House results is weak: ten states redrew for 2026, and some seats had one candidate. This is why the House comes last |
| 3 | **VoteHub has no 2028 general-election polls** under any poll type I tried. It has 330 primary polls: 312 national, 10 for New Hampshire, 8 for California | In 2027 there may be almost no evidence on how one nominee does against another. The matchup screen has to say so |
| 4 | **The FEC sync reads only House and Senate candidates** (`scheduler.ts`). `Phase_2C.md` F-95 assumes it covers presidential ones | Add office `P` to the sync (step C1) |
| 5 | **We follow 8 Kalshi events for 2028, and Texas is the only state.** Kalshi also has open markets for all 50 states, DC and the Maine and Nebraska districts, the matchup, the exact outcome, and state primaries | Add them now. Missed price ticks can't be recovered (step A1) |
| 6 | **`Phase_2C.md` section 1.2 is out of date.** F-20, F-50, F-04 and Google sign-in are now built and merged | Stage 2C.0 is mostly done. What remains is finding 5 and Phase 1B |

## 3. How it fits together

```mermaid
flowchart LR
    PR["Past results"] --> L["Lean per place<br/>F-81"]
    NP["National polls,<br/>economy, specials"] --> E["National environment<br/>F-82"]
    SP["State polls<br/>F-80"] --> SIM
    L --> SIM
    E --> SIM
    SIM["One daily run (Python)<br/>President + Senate + House"] --> D["Saved simulations"]
    CE["Nominee effects<br/>F-100"] --> M
    D --> M["Matchup, scenarios, paths<br/>(browser)"]
    U["User's picks<br/>F-99"] --> M
    D --> F["Forecast page<br/>F-83, F-84"]
    D --> T["Archive and track record<br/>F-50, F-89"]
```

- **Python** (`models/`, from Phase 4) computes the run once a day and writes only `model_*` tables. It never serves users.
- **The saved simulations** are one compact file per run in the bucket, listed on its `model_runs` row. About 4,000 simulations for 56 presidential units is under half a megabyte before compression. The Senate and House are separate files with the same simulation numbers, loaded only when needed.
- **The browser** does the filtering, so changing a nominee or calling a state updates at once with no server work.
- **Picks stay with the user.** They live in the link and in the browser, as in today's simulator. Nothing goes to the server, even for signed-in users.

**New tables**, each added by a Prisma migration in the step that needs it:

| Table | Holds |
|---|---|
| `model_runs` | One row per run: version, commit, input hash, seed, status, file locations (Phase 4) |
| `model_lean` | Lean per place and method version |
| `model_environment` | One row per day and part, plus the combined estimate |
| `model_forecast` | Per run, office and place: win chance, middle margin, range |
| `model_forecast_totals` | Per run and office: electoral vote or seat distribution, chance of control |
| `model_nominee_effects` | Per run and candidate: estimated effect, its uncertainty, the evidence used |
| `presidential_field` | The candidates offered in the picker and why each is listed. Owned by TypeScript, not the model |

**New reads**, under `/api/v1/forecast/2028`: `/latest`, `/runs`, `/president`, `/senate`, `/house`, `/field`, `/nominees`, `/environment`. Each one carries the model version and run time.

## 4. The presidential race: nominees, matchup, general election

### 4.1 What the user does

1. **Choose the nominees.** Two ways in:
   - *Quick:* pick one Democrat and one Republican. "Not decided" is always an option and means a generic nominee.
   - *State by state (F-99):* paint who wins each primary. A running delegate count shows when someone reaches a majority, and that person becomes the nominee. If nobody does, the page says so and asks the user to choose.
2. **See the matchup (F-100).** The map, electoral votes and chance to win for that pair, next to the same numbers for generic nominees. The difference is stated in words, with the evidence behind it.
3. **Add their own view.** A slider for each nominee: "I think this person runs 2 points better than a generic nominee." It is labelled as the user's assumption and never changes our forecast.
4. **Call the states.** Any state left alone follows the forecast. A panel shows where the user and the model disagree.
5. **Save and share.** One link holds the nominees, the assumptions and the calls. A saved, dated copy is scored after the election (F-92).

### 4.2 How a matchup is calculated

The daily run uses generic nominees. Choosing a person shifts it:

> margin in a state = generic margin + Democrat's effect − Republican's effect

Each effect comes from the same formula for everyone, with no hand adjustments (`Phase_2C.md` rule 10):

| Input | Used how |
|---|---|
| Head-to-head polls | How the person does compared with other nominees tested *by the same pollster in the same poll* |
| Favourability | A small effect, and only where polls exist |
| Home state | One historical average for every candidate, in that state only |
| No evidence | The effect is zero, and the range gets wider |

- **Effects are pulled strongly toward zero** and grow only as polls accumulate.
- **An effect must earn its place.** If it doesn't beat "zero effect" in backtests, we publish zero and say so. That test needs old head-to-head polls (decision 3).
- **The evidence level is always shown:** none, thin or good. Early on most pairs will say "none", which is why the user's own slider matters.
- **Generic nominees are the headline forecast** until each party has a presumptive nominee. We don't publish odds of who gets nominated; the poll average and the market price are shown instead, each labelled.

### 4.3 What the market can add

Kalshi prices both "wins the nomination" and "wins the presidency". Dividing one by the other gives the market's implied chance *if nominated*. On Dec 21 that was about 63% for Ossoff (15¢ ÷ 24¢) and 30% for Vance (9¢ ÷ 29¢).

It is worth showing as a separate, labelled market figure, never as an input to our forecast. Two limits:

- Matchup contracts trade at 1 to 8 cents, so a one-cent change swings the ratio wildly. Hide it below a minimum price.
- It isn't proof that a person is a stronger candidate. People tend to win nominations in the same worlds where their party is doing well.

### 4.4 Who is in the picker

**The owner keeps the list in the admin dashboard** (decided Dec 21), so it never depends only on an outside API. For each person the admin sets the party, the status (declared, exploratory, withdrawn, declined or nominee), the date and a source link. Changes show on the site within a minute or so.

- **FEC filings are suggestions.** The admin can look them up and add one with a click. Nothing is added automatically.
- **People who are only polled** can also be picked, marked "polled, not declared", if they appear in at least half of the national primary polls from the last 90 days. The admin's entry always wins: marking someone "declined" removes them.
- The list is alphabetical, with the reason each person is on it.

## 5. The Senate and the House

| | Senate | House |
|---|---|---|
| **Seats** | 34 regular seats, plus any specials | All 435 |
| **Starts from** | State lean, incumbency, open seats, the national environment | The same, by district |
| **Polls** | Race polls already sync from VoteHub | Few districts are ever polled; mostly the lean |
| **Waits for** | The presidential model | #162: new lines and presidential results by district |
| **User tools** | Pick a winner per seat, count to a majority | Pick a winner per seat, plus a national swing |

- **They move with the presidency.** Because all three offices share the same simulations, a user can ask "if this ticket wins, who controls the Senate?" and get a consistent answer. A 50–50 Senate goes to the simulated vice president's party.
- **F-99 gets Senate and House modes (change).** It covers only the nominations and the presidential map today. The midterm simulator already does this for 2026, so it needs 2028's seats and holders.

## 6. Build order

Each step is one Spec Kit spec and, where possible, one pull request behind a feature flag. IDs in brackets come from `Phase_2C.md`.

### Stage A: capture now

| Step | Work | Done when |
|---|---|---|
| **A1** | Add the 2028 state, district, matchup, exact-outcome and first few primary-state markets to `KALSHI_TRACKED_EVENTS`. Unknown events are already followed under their own ticker, so this is mostly a setting. Estimate tick volume against the 5 GB disk first | A day of archive rows exists for each |
| **A2** | Phase 1B as written: store national and 2028 primary polls | Its own checklist passes |
| **A3** | Correct `Phase_2C.md` for section 2's findings; add the feature IDs to the spec inputs | Docs agree |

### Stage B: foundations

| Step | Work | Done when |
|---|---|---|
| **B1** | Import state-level presidential results before 2000. MIT publishes a separate dataset; check its coverage and terms | Every state has results back to 1976, and totals match the source |
| **B2** | The view switch (2028 forecast / Historical analysis) and the 2028 hub, with the Senate seats and the calendar (F-94, #148, #161) | Every old link still works |
| **B3** | **Your map (F-99), general election:** move the simulator's logic into Whitehall's look, add quick nominee choice as labels, and add the Senate mode. No forecast numbers yet | A link reopens the same map; old simulator links redirect |
| **B4** | Lean and national environment (F-81, F-82), in Python | Swapping the party labels flips every number exactly |
| **B5** | Backtests of the fundamentals (first half of F-89) | Each year is predicted by a model that never saw it, and the page says so |

### Stage C: the presidential forecast, the main release

| Step | Work | Done when |
|---|---|---|
| **C1** | The presidential field: the admin's list of who is running, FEC suggestions, the polled group, name matching across polls and markets | Every listed person has a reason and a source |
| **C2** | 2028 polls into the model (F-80) | Fits the owner's design (decision 2) |
| **C3** | **The presidential model and forecast page** (F-83), frozen and archived daily | Same inputs and seed give the same output; backtest calibration is published |
| **C4** | **Nominee matchups** (F-100): effects, evidence levels, the user's slider | Generic versus generic matches the headline exactly |
| **C5** | Join F-99 to the forecast: fill the rest, where you differ, open as a scenario | The user's map and the forecast agree on untouched states |
| **C6** | Why it moved, paths to 270, signal board (F-90, F-86, F-88) | The parts of a move add up to the whole |

### Stage D: Senate, primaries and scoring

| Step | Work | Done when |
|---|---|---|
| **D1** | **Senate forecast** (F-84, first half) | Seat odds and control come from the same run as C3 |
| **D2** | Scenario studio and model variants (F-85, F-87) | Too few matching simulations shows a message, not a number |
| **D3** | **State-by-state nominations** (rest of F-99) and the primary tracker (F-95) | Delegate counts follow each party's published rules, or say "not set yet" |
| **D4** | Save and score a forecast (F-92); score ourselves on the November 2027 races (F-89) | Every forecast is frozen before the polls close |

### Stage E: the full cycle and the night

| Step | Work | Done when |
|---|---|---|
| **E1** | Redistricting (#162), including presidential results on the new lines | Each district names the map it uses |
| **E2** | **House forecast** (F-84, second half) and F-99's House mode | All 435 seats have a forecast or a stated reason why not |
| **E3** | Polling-miss view, the changing electorate, downloads (F-91, F-96, F-93) | — |
| **E4** | Election night: what's still out, live forecast, when will we know (#177, F-97, F-98) | A full rehearsal on the 2026 night |

### What sets the dates

I kept `Phase_2C.md`'s stage dates as the latest dates. Phases 0 to 2 were built far faster than planned, so building is unlikely to be the limit. These things are:

- **The release gate:** no forecasting work before the Feb 26, 2027 release and Phase 4 (`PLAN.md` section 0.1).
- **The November 2027 elections.** The model must be frozen and public before them, or it reaches 2028 with no live record.
- **Outside events:** candidates filing, pollsters testing matchups, parties setting delegate rules, and states finishing their maps.

**If time runs short,** cut E3, then F-87, then the delegate forecast. **Never cut** C3, C4, F-89, or the daily freeze and archive.

## 7. How we'll know the model is sound

- **Party swap:** exchanging the party labels in the inputs mirrors every output. This runs in CI.
- **Reproducible:** a past run rebuilt from its saved inputs gives the same numbers.
- **Honest backtests:** each election is held out in turn, using only data available at the time.
- **Calibrated:** things we called 70% happened about 70% of the time, with the number of cases shown.
- **Compared with simple rivals:** "same as last time" and the plain poll average. If the model can't beat them, we say so.
- **Consistent:** the forecast page, the matchup page and the user's map give the same number for the same question.

## 8. Decisions needed

| # | Decision | My recommendation | Blocks |
|---|---|---|---|
| 1 | ~~Can the no-model parts (B1 to B3) start before Phase 4?~~ `PLAN.md` says no forecasting work before the release and the Python layer | **Decided Dec 21: they start now** (section 10) | Done |
| 2 | **Your polling design (F-80)** | It should return an average, its spread, the poll count and a "no polling" state per state and day, **and keep which nominees each poll tested** | C2 to C4 |
| 3 | **Old polls for backtests.** Check the terms of the FiveThirtyEight archive | Use it if the terms allow; otherwise publish nominee effects as zero with wider ranges | C4, F-91 |
| 4 | **Add F-100, and split F-84 into Senate then House** | Yes to both | C4, D1 |
| 5 | ~~Real names in the picker~~ | **Decided Dec 21:** yes, from the admin's list (section 4.4) | Done |

`Phase_2C.md` section 8's other open decisions still stand: outside ratings, accuracy by horizon, the public date, market prices as an input, the name, and which pages need sign-in.

## 9. Main risks

| Risk | What we do |
|---|---|
| **People read a matchup as solid when nothing supports it** | The evidence level sits beside the number, and "none" gives the generic result with a wider range |
| **Too few elections to learn from** | A small model, older results (B1), and each year held out in turn |
| **Nobody publishes state-level head-to-head polls until 2028** | The lean and the environment carry the forecast; the user's slider carries the matchup |
| **Candidate names differ between polls, markets and the FEC** | One reviewed list in `presidential_field`; an unmatched name goes to review, never a guess |
| **Phase 5 competes for the same months** | #148, #161 and #162 are already in this order; the rest of Phase 5 waits or gets its own slot |

## 10. First build: everything that needs no forecast (Dec 21)

On the `Phase2c` branch, with the shared shapes in `docs/plans/phase-2c-contracts.md`.

| Spec | What | Steps |
|---|---|---|
| `specs/016-presidential-field/` | Who is running, kept in the admin dashboard | C1 |
| `specs/017-2028-view/` | The two views, the 2028 hub, the primaries page, and the "released soon" pages | B2, part of D3 |
| `specs/018-your-map/` | Fill in the map: nominations by state, president, Senate | B3, part of D3 |
| `specs/019-forecast-inputs/` | More 2028 markets followed; presidential results before 2000 | A1, B1 |
| `specs/020-national-polls/` | Phase 1B: national and primary polls stored | A2 |

**Every screen that needs a forecast says "Forecasting features will be released soon"** and shows no number: Forecast, Scenarios, Paths to 270, Signal board, Track record and Election night 2028.

**After it deploys (owner):**

1. Add the people who have declared, in the admin dashboard under "2028 presidential candidates". The list ships empty.
2. If `KALSHI_TRACKED_EVENTS` is set on Railway's `api`, remove or extend it: it overrides the new default of 73 events.
3. Run the past-results import on production. It should add 2,018 rows (`specs/019-forecast-inputs/`).
4. Check that the next poll sync succeeded (`specs/020-national-polls/tasks.md`), and look at the review queue: VoteHub lists far more 2026 race polls than before.
5. After a day, compare the new rows in `market_ticks` with the estimate (about 2 MB a day). At ten times that pace the 5 GB volume would fill within a year.

**Facts kept by hand, to recheck:** Tennessee's senator (January 2027), Senate retirements, and the primary calendar (2027). They are in `CODE/src/features/whitehall/seats2028.ts` and `hub2028/calendar.ts`.
