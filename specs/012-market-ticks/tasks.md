# Tasks: Market price tick capture

- [x] T1 Settings `KALSHI_TRACKED_EVENTS` and `KALSHI_TICKS_ENABLED`, documented
- [x] T2 Recorded fixtures of the eight events (Dec 21), trimmed
- [x] T3 Catalog reads followed events, with race keys that include the year; tests on the fixtures
- [x] T4 Hourly snapshots keep only 2026 markets; test
- [x] T5 `market_ticks` table and migration
- [x] T6 Tick buffer and writer, with unit and database tests
- [x] T7 The live feed writes ticks from `applyTicker`; test
- [x] T8 Signals lists followed markets; frontend types and test
- [x] T9 All checks pass
