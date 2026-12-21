# Spec: Daily signal archive (F-50)

**Branch:** `phase0/f50-signal-archive` (stacked on `phase0/f20-market-ticks`) · **Issue:** #175 (archive) · **Date:**
Dec 21, 2026 · **Status:** built, not deployed

## What and why

The scorecard (F-12) can only grade a signal we stored on the day it was published. Prices and poll averages move every
day and aren't kept as of a past day: hourly snapshots cover only 2026 races, and poll averages are computed when they're
read. This feature stores, once a day, every signal we already have for every race that has one, in a new
`signal_archive` table. Ratings sources come later, each once its terms are checked.

## User stories

1. **(P1)** As the owner, every day has one row per race and signal, so any later screen can show "as of" that day.
2. **(P1)** As the owner, a restart, a second run or a late run on the same day never changes or duplicates a row.
3. **(P2)** As the owner, a day the Kalshi feed is down still archives the polls, and the prices are filled in by a later
   run that day once the feed is back.

## Requirements

- **R1** `signal_archive` has one row per `(race_key, signal, day)`: a value, its unit, its source, when it was
  captured, and a JSON `detail` with what's needed to read it. Rows are only ever inserted.
- **R2** `day` is the calendar date in New York (America/New_York) when the row was captured.
- **R3** **Kalshi:** for each market on the live board (2026 and followed, F-20) with a price, signal `kalshi:<market
  ticker>`, value the price in dollars (0 to 1, 4 places: the bid/ask midpoint, else the last trade), unit `usd`,
  source `kalshi`. Detail: event ticker, outcome, party, price type, yes bid, yes ask, and when the price was last
  updated. Only while the socket is live, so a stale board is never archived as that day's price.
- **R4** **Polls:** for each race with published polls whose average (method `polls-avg-v1`) has the status `average`,
  signal `polls-avg-v1:<candidate key>` per candidate, value the share in percent, unit `pct`, source `votehub`. Detail:
  name, party, FEC ID, pollster count, newest end date, window. `too_few`, `stale` and `none` write no row: no number
  is archived that the site would not show as an average.
- **R5** A race with no signal that day has no row. A missing price or poll is never stored as 0.
- **R6** The job runs in `api`'s scheduler every hour from 12:05 PM to 11:05 PM New York time, and once 8 minutes after
  boot when it's past noon there. Each run inserts only rows the day doesn't have yet. `SIGNAL_ARCHIVE_ENABLED`
  (default true) turns it off.
- **R7** The run logs what it wrote and why a source was skipped.

## Edge cases

- **Feed down at noon:** polls are written at 12:05; the prices at the first later run with the feed live.
- **Daylight saving:** the schedule and the day are New York's, so the day changes at New York midnight all year.
- **A market added mid-day** (a new followed event): archived by the next hourly run.
- **No polls database** (`POLLS_DATABASE_URL` unset) or never synced: polls are skipped and logged; prices still run.

## Out of scope

Ratings (Cook, Sabato, Inside Elections), model outputs, national polls (approval, generic ballot: kept in memory only),
an API or screen that reads the archive, and back-filling past days.

## Success

After deploy, each day from Dec 22 has one `signal_archive` row per followed market with a price, and per candidate in
every race with a poll average, and running the job again that day adds nothing.
