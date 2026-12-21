# Plan: Market price tick capture

## How

- **Setting:** `KALSHI_TRACKED_EVENTS` and `KALSHI_TICKS_ENABLED` in `backend/src/config/env.ts`, documented in
  `backend/.env.example`.
- **Catalog** (`services/kalshi/catalog.ts`): `parseFollowedEvent(ticker)` maps a ticker to a scope, race key, state and
  party rule. `buildCatalog` reads each followed event after the 2026 control events and before the 2026 Senate and
  House searches, and drops a ticker it already has. New scopes (`NATIONAL_PRESIDENT`, `NATIONAL_POPULAR_VOTE`,
  `STATE_PRESIDENT`, `PRESIDENTIAL_NOMINEE`, `OTHER`) live in TypeScript only. 2028 control reuses `NATIONAL_HOUSE` and
  `NATIONAL_SENATE` with its own race key.
- **Hourly snapshots** skip `followed` markets, and `snapshotRows` skips any scope the `MarketScope` enum doesn't have.
  No enum migration.
- **Table** `market_ticks` (new migration), ready for TimescaleDB (Phase_dev 5.2): primary key
  `(market_ticker, ts, seq)`, which also serves reads by `(market_ticker, ts)`; an index on `ts` for the stale-data
  alert (F-04); no `id`, no `updated_at`, no partitions, no foreign keys.
- **Writer** (`services/kalshi/ticks.ts`): `TickBuffer` takes rows from `applyTicker` synchronously, assigns `seq`, drops
  unchanged prices, and flushes with `createMany({ skipDuplicates: true })` on the feed's timer. `stop()` flushes once.
- **Frontend:** `KalshiScope` gains the new scopes and `followed`. The Signals screen gets one panel, "Markets we follow",
  that lists each followed race's top outcomes from the live board. It renders nothing when no market is followed, so the
  setting is its switch. No new screen.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | Outcomes are listed by price, highest first, the same for every party and person. No party is guessed |
| II Numbers from code | Prices are Kalshi's, stored as sent |
| III Market prices are not forecasts | The panel says "market price", Kalshi, the price type and the time |
| IV Missing is not zero | A 0 or 1 price is stored as null; an unpriced market shows "No price" |
| V Source and time, append-only | Ticks are insert-only, with Kalshi's time and ours. **Exception:** ticks don't link a `DataSource`, `IngestionRun` or `RawArtifact` per row, and the raw message isn't kept: at socket rates that would multiply the storage. The table is Kalshi-only by name, and the row holds every price field the message has |
| IX One platform | Same `api`, same database |
| Feature flags | `KALSHI_TICKS_ENABLED` on `api`; the panel shows only when the setting follows something |
| Migrations | One new, additive migration |
| Jobs and feeds | The socket stays the single `api` replica's, as today |

## Storage

About 218 markets. Each row is about 120 bytes with its key. At 100,000 price changes a day that is about 12 MB a day,
360 MB a month; watch it against the database's 5 GB volume (Phase_dev 6.7).
