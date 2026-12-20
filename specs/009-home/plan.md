# Implementation Plan: The result, post-election mode and election night

**Branch**: `p2/home` | **Date**: 2026-12-20 | **Spec**: [spec.md](spec.md)

## Summary

The home reads the one results request every screen already shares (`useLiveResults`, `GET /api/v1/bootstrap?units=none`) and works everything out in the browser with small pure functions. No new route, table or dependency.

## Approach

- **Seats** (`home/seats.ts`): each live race becomes the replay's `RaceMoment`, so `seatsOf` counts both screens the same way. `replay/SeatCounts.tsx` exports its `Chamber`, its key and its source line for the home to reuse.
- **Count status** (`home/status.ts`): one group per race, in a fixed order, for all 470 codes; the open races for the table.
- **Certification** (`home/certification.ts`): states from their races; deadlines from `finalStatus`; the map layer (`home/certLayer.ts`) in the shape `ExtraLayer` wants.
- **Screen** (`screens/HomeScreen.tsx`, `home/*.tsx`): Whitehall's `Pane`, `SourceLine`, `Chip`, `ReadState` and classes. Styles that are the home's own go in `home/home.css`.
- **Election night** (`war-room/night/`): NightOps takes the old home's live panels and a head that says the night is over, with the replay link. The wall reuses it. `command/CommandView`, `Theater`, `TargetCard` and `KeyFigures` go.
- **Post-election wording:** one-line changes where a string still looks ahead.

## Constitution check

| Principle | How it is met |
|---|---|
| I. Nonpartisan | Parties are counted by the same rules both ways; a tie goes to no one; D and R marks differ in shape as well as colour |
| II. Numbers from code | Every figure comes from the API through tested functions |
| III. Prices are not forecasts | The home shows no prices. Night panels keep "market price, Kalshi"; closed markets say so |
| IV. Missing is not zero | Not reported, unopposed, no status and failed to load each have their own words; certification with nothing recorded is "No certifications recorded yet" |
| V. Source and time | Each pane has a source line with its "as of" |
| Accessibility | Bars have text equivalents, tables have headers, targets are 40px on a phone |

## Files

`CODE/src/features/whitehall/home/`, `screens/HomeScreen.tsx`, the home, night and wall lines of `shell/routes.tsx`, exports in `replay/SeatCounts.tsx`, `CODE/src/features/war-room/{command,night,wall}/` and the War Room files named in the brief. One-line wording fixes elsewhere.

## Testing

Unit tests for seats, groups, open races, certification by state, deadlines and the layer, on invented races. Rows written to the local database (certified, recount, contested, runoff, ranked choice) to see each case on screen. Playwright at 1440px and 390px, light and dark, with the API up and down.
