# Plan: Daily signal archive

## How

- **Table** `signal_archive` (new migration), ready for TimescaleDB (Phase_dev 5.2): primary key
  `(race_key, signal, day)`, indexes `(race_key, day)` and `(day)` (the stale-data alert reads the newest day), no id,
  no `updated_at`, no partitions.
- **Rows** (`services/signal-archive/archive.ts`): pure functions turn the feed's prices and the poll averages into rows.
  `newYorkDay(now)` gives the day. `writeArchive` inserts with `createMany({ skipDuplicates: true })`, so the first value
  of the day stays and a second run adds only what's missing.
- **Prices** come from the live feed in the same process (`KalshiLiveFeed.priceInputs()`, also used by the hourly
  snapshot), only while it's live.
- **Polls** come from the polls database: the races with published polls, then `getRaceAverages`, the read the site uses.
- **Scheduler** (`jobs/scheduler.ts`): `cron.schedule('5 12-23 * * *', …, { timezone: 'America/New_York' })` and an
  after-boot run.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | Every market and candidate is archived the same way; signal keys are tickers and candidate keys |
| II Numbers from code | Kalshi's prices and the coded poll average, unchanged |
| III Market prices are not forecasts | Prices and poll averages are separate signals with their own source and unit |
| IV Missing is not zero | No row for a missing price or average; `too_few`, `stale` and `none` write nothing |
| V Source and time, append-only | Each row names its source and capture time; insert-only. **Exception:** rows don't link an `IngestionRun` or `RawArtifact`; the prices' raw ticks are in `market_ticks` (F-20) and the polls' raw records in `polls.raw` |
| Feature flags | `SIGNAL_ARCHIVE_ENABLED` on `api` |
| Migrations | One new, additive migration |
| Jobs | Safe to run twice: inserts skip existing keys, so no lease is needed. It is a few hundred rows, not a long sync |
