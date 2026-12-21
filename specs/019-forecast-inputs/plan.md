# Plan: Forecast inputs

## Part 1

- `backend/src/config/env.ts`: the default list. `.env.example` says a value replaces it.
- `backend/src/services/kalshi/shared.ts` and `CODE/src/features/election-monitor/useKalshiLive.ts`: four new scopes, `DISTRICT_PRESIDENT`, `PRESIDENTIAL_PRIMARY`, `PRESIDENTIAL_MATCHUP` and `PRESIDENTIAL_OUTCOME`. They live in TypeScript only, so there is no migration.
- `backend/src/services/kalshi/catalog.ts`: `parseFollowedEvent` reads the new shapes, and `readFollowedSeries` reads long series in pages of 200 events.
- `CODE/src/features/war-room/signals/`: `followedGroups` splits the panel into national, primaries and places.
- The socket already subscribes 200 markets at a time, so 525 is three messages.

## Part 2

- `CODE/scripts/build-past-results.mjs`: `buildEarlierPresident` reads the state file. `--only=president-state` builds these years alone, for when the larger raw files aren't on the machine.
- `meta.json`: `offices.president` gains `countyYears` and `earlier` (the second dataset). `president-series.json` gains `countyYears`; its county lists start in 2000 as before.
- `backend/src/features/history/`: `counties` may be absent before 2000 only, and those files get the source key `mit-election-lab-president-state`. No migration.
- `CODE/src/features/election-monitor/pastResults.ts`: `datasetFor` picks the source to cite for a year, and `marginHistory` pairs margins with the right years.

## Constitution check

| Rule | How it is met |
|---|---|
| Nonpartisan | The same primaries, rules and layout for both parties. Panel order is fixed by kind, then price |
| Numbers from code | Votes are the source's; margins are computed |
| Market prices are not forecasts | The panel still says so, with venue, price type and time |
| Missing is not zero | No `counties` key before 2000. An unnamed candidate stays unnamed |
| Source and time | Each year cites the dataset it came from. The South Carolina correction is noted on screen and in the API |
| Left-out rows are reported | The build prints them: three lines, by reason |
| Additive changes | No migration, and no change to a stored row for 2000 to 2024 |
| Tests | Recorded Kalshi events, the six files, the importer against a real database, and the screens' missing-county text |
