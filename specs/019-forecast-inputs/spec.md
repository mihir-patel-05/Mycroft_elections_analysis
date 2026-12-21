# Spec: Forecast inputs

**Branch:** `Phase2c` · **Plan:** `docs/plans/phase-2c-implementation.md` steps A1 and B1 · **Date:** Dec 21, 2026 · **Status:** built, not deployed

## What and why

The 2028 forecast needs two things we can't get later or don't have yet:

1. **Kalshi prices for every state.** A price we don't store is gone. We follow 8 events today, and Texas is the only state.
2. **Presidential results before 2000.** We hold seven presidential elections, too few to test a model on. MIT has 1976 to 1996 by state.

This feature makes no forecast.

## Part 1: more 2028 markets

The default `KALSHI_TRACKED_EVENTS` grows from 8 events (220 contracts) to 73 (525). Every ticker was open on Dec 21, 2026.

| Events | Count | Race key | Party |
|---|---|---|---|
| `KXPRESSTATE-XX-28` | 50 | `PA-PRES-2028` | from the ticker |
| `KXPRESDISTRICT-DC-28` | 1 | `DC-PRES-2028`, like a state | from the ticker |
| `KXPRESDISTRICT-ME01-28` and `ME02`, `NE01`, `NE02`, `NE03` | 5 | `ME-02-PRES-2028` | from the ticker |
| `KXPRESMATCHUP-28NOV07` | 1 | `US-PRES-MATCHUP-2028` | none: a contract names two people |
| `KXPRESOUTCOME-28NOV07` | 1 | `US-PRES-OUTCOME-2028` | none, for the same reason |
| `KXDPRESPRIMARY-28IA`, `NH`, `NV`, `SC` | 4 | `NH-PRES-PRIMARY-D-2028` | the primary's |
| `KXRPRESPRIMARY-28IA`, `NH`, `NV`, `SC` | 4 | `NH-PRES-PRIMARY-R-2028` | the primary's |
| The seven national events followed before | 7 | unchanged | unchanged |

- **R1** Both parties get the same primaries and the same rules.
- **R2** An event of a shape we don't know keeps its own ticker as its key and has no party.
- **R3** Five or more events of one series are read together. A catalog refresh makes 19 requests for the followed events, not 73.
- **R4** If a series can't be read, the previous catalog is kept and its events aren't reported as gone.
- **R5** "Markets we follow" on Signals shows the national markets and folds the primaries and the places away.
- **R6** 2028 markets never count toward a 2026 figure: not coverage, big moves, hourly snapshots or the history API.

### How much it stores

| | Rows a day | Size a day |
|---|---|---|
| `market_ticks`, all 73 events, at today's pace | 6,000 to 8,000 | about 2 MB |
| of which the 65 new events | about three quarters | about 1.5 MB |
| `signal_archive`, one row for each priced contract | up to 525 | about 0.24 MB |

At that pace both tables take about 0.8 GB a year, on a 5 GB volume.

How this was measured on Dec 21:

- Kalshi's one-minute price history for all 525 contracts over 24 hours has 5,732 price changes. That is a floor: several changes inside one minute count as one.
- Asking for all prices every 12 to 13 seconds for 14 minutes found 75 changes, or about 7,800 a day. That is also a floor, and a small sample.
- A row takes 258 bytes with its index (200,000 made-up rows written to a local database), not the 120 that spec 012 assumed. An archive row takes 449.

**What we don't know.** This is one quiet day, 22 months before the election, and the live socket was not tested because it needs a key. Trading will grow. At ten times today's pace, ticks alone take about 20 MB a day, or 7 GB a year, which is more than the volume. So this is safe now and not for the whole cycle. The size alert at 70% of the volume (F-04) is the signal to act, and by then the choices are compression, a larger volume or a shorter list.

There is no separate limit for thin markets. The 112 state and district contracts made only 145 of the 5,732 changes, so limiting them would save almost nothing. `KALSHI_TRACKED_EVENTS` and `KALSHI_TICKS_ENABLED` are the brakes.

## Part 2: presidential results by state, 1976 to 1996

Source: MIT Election Data and Science Lab, [U.S. President 1976–2024](https://doi.org/10.7910/DVN/42MVDX), Harvard Dataverse version 10.1 (Sep 4, 2026), CC0. It needs no account and no agreement. The file's MD5 matches Dataverse's.

- **R7** Six files, `president-1976.json` to `president-1996.json`, in the shape of the others but with no `counties`.
- **R8** They carry their own dataset name, DOI and version, in the files, the database and on screen.
- **R9** The files for 2000 to 2024 don't change by a byte. Only `meta.json` and `president-series.json` do.
- **R10** The state map, Compare by state, and place pages show these years. Maps and comparisons by county, and the simulator, don't offer them, and where a reader could ask, the screen says why.
- **R11** Loading a file twice changes nothing.
- **R12** South Carolina 1992 uses the FEC's count, with a note, because MIT's file is wrong there.

What differs from the official counts: `docs/plans/past-results-import.md`.

## Owner steps

1. **Check Railway's `KALSHI_TRACKED_EVENTS` on `api`.** If it is set, it replaces the new default, and nothing new is followed. Remove it, or add the new events to it.
2. **Deploy**, then check that Signals lists 73 markets under "Markets we follow": 9 national, 8 primaries and caucuses, 56 states and districts.
3. **Load the new years into production** after the website has deployed, with the command in `docs/plans/past-results-import.md`. It should insert 2,018 rows and change nothing else.
4. **After a day,** compare the rows in `market_ticks` with the estimate above.

## Not included

- The other states' primaries. Each is one more ticker in the setting.
- Presidential results by county before 2000. This source has none.
- Reading MIT's state CSV straight into the database. The importer says to load the JSON.
