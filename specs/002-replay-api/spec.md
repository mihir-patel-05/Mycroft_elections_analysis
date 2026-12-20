# Feature Specification: the replay, count and scorecard reads

**Feature Branch**: `p2/replay-api` | **Created**: 2026-12-20 | **Status**: Built, in review

**Input**: #138. The reads behind the election-night replay (F-10), how the count came in (F-16) and the signal scorecard (F-12).

## What and why

We hold every count, race call and hourly market price we saw from Nov 3, 2026. Nothing serves them over time yet: the site only reads the latest result. These five reads let the replay, the count pane, the race page and the scorecard show what was known at any moment, with the gaps left as gaps.

| Read | Answers |
|---|---|
| `GET /api/v1/replay/2026` | The night: every moment the scrubber can stop on, each race's count over time, calls, gaps |
| `GET /api/v1/replay/2026/prices` | Hourly Kalshi prices per race |
| `GET /api/v1/replay/2026/races/NH-01` | One race: every stored snapshot, its counties, its prices |
| `GET /api/v1/replay/2026/count?office=senate&state=NH` | When each state, or each county of a state, reached 50%, 90% and 99% of its final count |
| `GET /api/v1/scorecard/2026?cutoff=2026-11-03T23:00:00Z` | How well market prices and polling averages did |

The shapes are in `CODE/src/features/whitehall/api/types.ts`, checked here by `backend/src/features/replay/contracts.ts`.

## User stories

1. **Replay (P1).** As a user I scrub the night and every number is the newest stored count at or before that moment, with its own "as of" time. *Test:* ask for a frame between two snapshots and get the earlier one, never a blend.
2. **The count (P1).** As a user I see when each state and county reached 50%, 90% and 99% of its final count. *Test:* a milestone crossed while the feed was down is a range, not a time.
3. **The scorecard (P1).** As a user I see how each signal did, on how many of the 470 races, and why the others were left out. *Test:* swap the party labels and no score changes.
4. **Rehearsal (P2).** As the team we can fill a local database with an invented night and test every screen on it. *Test:* the same command gives the same night, and none of it shows unless test data is allowed.

## Requirements

- **FR-001** A frame shows the newest published snapshot at or before it. Nothing is interpolated.
- **FR-002** The last frame equals the current result of every race.
- **FR-003** A stretch when nobody was reading the feed is a gap. A quiet stretch, when the feed was read and nothing changed, is not.
- **FR-004** Shares counted divide by the final count, never by the feed's "percent reporting".
- **FR-005** Every call says "civicAPI decision desk", and whether its time is the source's or when we first saw it. A withdrawn call stays, with the time it was withdrawn.
- **FR-006** Prices are the stored hourly Kalshi prices. A side with no price is null. It is never worked out from the other side.
- **FR-007** Each signal is scored only on races where it had a value at the cut-off. Races scored plus races not scored, by reason, is always 470. Each reason lists its races.
- **FR-008** 2018 to 2024 answer `available: false` with a reason, any other year is a 404, and a bad parameter is a 400.
- **FR-009** Test and mock rows are left out unless `CIVICAPI_ACCEPT_TEST_DATA=true`, and then `meta.isMockData` is true.
- **FR-010** `/replay/2026` is under 700 KB compressed, and under 750 ms at the 95th percentile once cached.

## Decisions

**Which time a count carries.** The snapshot's `source_updated_at`, the same "as of" time the live results show.
For a race read from its own page, that is civicAPI's time for the race. For a race read from the national list it is the moment our reader first saw the numbers, because the list's own time stood still at Oct 23 all night. So both are right to within one read (30 seconds).
Two guards: a time later than when we received it, or more than 30 minutes earlier, is replaced by when we received it.
`published_at` is later by however long the save took. `count_changed_at` was filled in afterwards for the night's rows, so it adds nothing. When the same count is stored again (the finals passes added counties in November), the replay keeps the time the count was first seen.

**What a gap is.** Our reader saves a count only when it changes, so a long time between counts proves nothing. `ingestion_runs` has one row for every read, and says which chamber failed. (A certification somebody types in also has a row; it isn't a read.) A gap is a stretch longer than two replay steps with no successful read of that chamber: 10 minutes on the night, 1 hour until Nov 6, 2 hours after that, and 13 hours once the reader moved to its 6-hourly passes. It counts only between the state's first poll closing and the race's last change. A county also has a gap from the first count of its race that came without it until it came back. Most races had no county detail until Nov 12.

**The frames.** Every 5 minutes from 6:00 PM ET Nov 3 to 6:00 AM Nov 4, every 30 minutes to 6:00 AM Nov 6, hourly to the last call, then the last call itself. If any count moved after the last call, one more frame is added at the last change, so the replay ends on today's numbers.

**Final count.** The current count, marked certified while a certification stands (one an admin undid doesn't count). When the state certified a different total, the race shows the state's, its counties keep the feed's counts and stay unofficial, and the answer names the race.

**Votes with no name.** Write-ins the feed doesn't name are one extra "Other write-ins" candidate, so a race's votes always add up to its total.

**Milestones.** The first count from which the race stayed at or above the mark, so a mistaken spike that was later corrected doesn't count. Margins need both a Democrat and a Republican on the ballot; otherwise they are null. The margin at 10% is null when 10% was passed inside a gap.

**A state's House row** adds up the newest count of each of its House races.

**Runoffs.** A race whose top two advanced has no call in the replay, because nobody won it that night; its kind is "runoff". That stays true once the runoff is recorded: the replay shows Nov 3. The scorecard scores the race on the runoff once an admin records it, uses the runoff's margin, and says so. Until then the race is not scored, with that reason.

**Prices** stop 24 hours after a race is called, when they sit near 99¢ and say nothing new. In a race with two candidates of one party, that party has no single price and is null.

**Scoring a market price.** For each race, `½ × Σ (price − outcome)²` over its contracts, where the outcome is 1 for the winner's contract and 0 for the others. If the prices add to less than 1, the rest counts as one more contract, "anyone else". With a Democratic and a Republican contract that add to 1 this is exactly the usual `(p − outcome)²`. With one contract it is that contract's own `(p − outcome)²`. It is the same for an independent winner and for two candidates of one party, and swapping the parties changes nothing.
The price is the newest one fetched at or before the cut-off, at most 6 hours old.

**Called right** means the highest-priced side won. A tie for the highest is not right, and its `favours` is null.

**Scoring a polling average.** The site's own average (`polls-avg-v1`) as of the cut-off day, from polls that had ended and that we had already seen by then. The error is the average's lead minus the same two candidates' final margin, in points. It has no Brier score, because an average is not a probability.

**Calibration** uses the favourite's price, in ten bins 5 points wide from 50¢ to 100¢. (In a race with three or more contracts a favourite can be under 50¢; it gets its own bin.)

**The cut-off** can be any hour from Oct 1 to 6:00 PM ET Nov 3. Later would score prices that had already seen votes.

**Unopposed races** are not scored: there was nothing to predict.

## Edge cases

A count that goes down is shown and flagged. Alaska and Maine show first choices. FL-10 prints no votes, so its count is 0 and its kind is "unopposed". Nebraska, Idaho and South Dakota have no Democrat in their Senate races, so their margins are null. A candidate added mid-count has 0 before then.

## Out of scope

The screens, CSV export, nights before 2026, ticks finer than hourly, pollster ratings, entering certified numbers (F-13).

## The rehearsal night

```
cd backend
npx tsx src/scripts/seed-rehearsal-night.ts <saved /api/v1/bootstrap file>
```

It writes to `DATABASE_URL` and `POLLS_DATABASE_URL`, and stops unless both are on localhost. Use two empty databases with the migrations applied. If they hold results, prices or polls it did not write, it stops; `--replace` deletes those first. It takes under a minute, and running it again gives the same night. The current results are the real ones in the file. Everything before them is invented, marked as test data, and from a source named "MOCK rehearsal". To see it, start the API with:

```
CIVICAPI_ACCEPT_TEST_DATA=true FEATURE_ELECTION_DASHBOARD=true RESULTS_PROVIDER_ENABLED_IDS=civicapi
KALSHI_SNAPSHOTS_ENABLED=false KALSHI_SETTLEMENTS_ENABLED=false
```

The poll sync has no switch of its own: an API left running fetches VoteHub's real polls at 20 past every third hour. Seed again with `--replace` if that happens.

Only these five reads hide test data. The older prices and polls endpoints show whatever is in the database, so never point a public API at a rehearsal database.

**What to look for** (Eastern time, Nov 3): nothing could be read from 8:05 to 8:50 PM; the House list alone was down from 10:20 to 10:45 PM; Hillsborough County is missing from NH-SEN from 9:30 to 10:30 PM; OH-SEN goes down after 11:15 PM; a call in IA-SEN at 11:10 PM is withdrawn at 11:31 PM.

## Measured on the rehearsal night

On the development machine, Dec 20: 15,635 counts (the real night stored 9,812), 375,019 vote rows, 25,448 feed reads, 105,401 prices. "First" is a new server's first answer; "cached" is the 95th percentile of 60 more.

| Read | First | Cached | Compressed |
|---|---|---|---|
| `/replay/2026` | 582 ms | 33 ms | 297 KB |
| `/replay/2026/prices` | 301 ms | 4 ms | 24 KB |
| `/replay/2026/races/TX-SEN` (254 counties) | 452 ms | 12 ms | 124 KB |
| `/replay/2026/count?office=house` | 367 ms | 16 ms | 144 KB |
| `/replay/2026/count?office=senate&state=TX` | 462 ms | 16 ms | 113 KB |
| `/scorecard/2026` | 335 ms | 2 ms | 16 KB |
