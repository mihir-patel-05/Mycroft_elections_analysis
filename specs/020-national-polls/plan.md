# Plan: National polls

## How

- **Database** (`20261221160000_national_polls`, polls schema, additive): `polls.partisan`, an index on
  `(poll_type, subject, end_date)`, and the table `votehub_averages`.
- **Parser** (`votehub-client.ts`, `votehub-v2`): reads the four types, state primaries, and VoteHub's daily averages.
  It fixes two faults in the feed: the answer "Dissaprove", and the sponsor text "[null]". `raw` keeps the original.
- **Sync** (`poll-sync.ts`): the same run, lease and rules; polls without a race skip the matcher.
- **Reads:** `national.ts` (environment and archive series), `primaries.ts`, `votehub-averages.ts`.
- **Archive** (`signal-archive/archive.ts`): national rows beside the race rows.
- **Web:** `home/national.ts` (words and chart shapes), `home/NationalPane.tsx`.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | Same card, wording and scale for each person; sponsors of either party are named and left out the same way; lines are ink, not party colours |
| II Numbers from code | `polls-avg-v1`, unchanged; VoteHub's averages as published |
| III Not forecasts | The pane says "Not a forecast" and predicts nothing |
| IV Missing is not zero | Every empty state has its own words; no average, no archive row; a missing day breaks the trend line |
| V Source and time | Credit, read time and poll dates on the pane; raw records in `polls.raw`. **Exceptions:** as for race polls, no `RawArtifact`; `votehub_averages` holds every value VoteHub sends but not the response itself |
| Accessibility | Solid and dashed lines, a full text description, and the trend as a table |
| Migrations, jobs | Additive; safe to run twice; the existing lease; one request a second |
