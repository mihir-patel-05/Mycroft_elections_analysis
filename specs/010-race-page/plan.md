# Implementation Plan: The race page

**Branch**: `p2/race` | **Date**: 2026-12-20 | **Spec**: [spec.md](spec.md)

## Summary

`screens/RaceScreen.tsx` serves both addresses: the list with no code, the page with one. The page reads the live results the shell already holds, so its head and result draw at once. Every other pane fetches its own data from an existing endpoint when it comes into view.

## Approach

- **Words** (`race/words.ts`): pure functions that turn a race into its head line, chips, certification timeline and the unofficial-against-certified table. Tested on both parties swapped.
- **Results types** (`war-room/results/liveResults.ts`): `LiveRace` gains the contract's `certification` record and `finalStatus.runoff`, which the shared frontend types lack.
- **The night** (`race/RaceNight.tsx`): the replay's one-race charts move out of `replay/RacePane.tsx` into `replay/RaceCharts.tsx`, used by both screens. A one-race index is built from `/api/v1/replay/2026/races/:code`, so the replay's engine, axis and scrubber work unchanged.
- **Swing** (`race/RaceSwing.tsx`): `/api/v1/compare` by county in the race's state, on the shared map with the race marked, and a table of the race's counties.
- **Signals** (`race/RaceSignals.tsx`): `/api/v1/scorecard/2026` at the default cut-off; the scorecard's race detail is shared, not copied.
- **Dossier panels** (`race/`): candidates, market, money, polls, past margins, Census profile, race log and saved forecast move in with their hooks and tests, restyled with `ui/parts.tsx`.
- **List** (`race/RaceList.tsx`): one pass over the live board, filtered and sorted in a pure function; rows are plain table rows, 470 of them, no virtualisation needed.
- **Lazy panes** (`race/WhenSeen.tsx`): an IntersectionObserver mounts a pane, and so starts its fetch, as it nears the screen.

## Constitution check

| Principle | How it is met |
|---|---|
| I. Nonpartisan | Head, margin and swing words are tested with the parties swapped. Ties lead nobody |
| II. Numbers from code | Every figure comes from the API through tested functions. No AI |
| III. Prices are not forecasts | "Market price" with venue and price type; hourly marks, never a line |
| IV. Missing is not zero | Not counted, unopposed, not comparable, no polling, nothing certified and failed to load each have their own words |
| V. Source and time | Each pane has a source line; the foot lists every source with its time |
| VIII. Mock data labelled | The shell's test-data band; invented names only in tests |
| Accessibility | Tables with headers, chips that read as words, keyboard scrubber, 40px targets at phone width, both themes |

## Files

`CODE/src/features/whitehall/race/`, `screens/RaceScreen.tsx`, the two race lines in `shell/routes.tsx`, `war-room/dossier/` and `war-room/results/` (moved or deleted), and extractions in `replay/`, `compare/` and `scorecard/` that leave those screens unchanged.

## Testing

Unit tests for the words, the list's filters and sort, the one-race index and the moved dossier functions. Playwright screenshots at 1440px and 390px, light and dark, against the rehearsal night with certified, recount, contested, runoff and ranked-choice races written to a local database.
