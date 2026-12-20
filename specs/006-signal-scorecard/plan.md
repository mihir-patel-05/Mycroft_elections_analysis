# Implementation Plan: Signal scorecard

**Spec:** [spec.md](spec.md) · **Branch:** `p2/scorecard`

## How

A React screen that reads `GET /api/v1/scorecard/:year` (`useScorecard`) and `GET /api/v1/elections` (`useElections`). No new dependency, no new API, no database change.

| File in `CODE/src/features/whitehall/` | Holds |
|---|---|
| `screens/ScorecardScreen.tsx` | Reads the address and the data, and picks the loading, failed, not available or scored view |
| `scorecard/params.ts` | Years, cut-offs, and the address to and from screen state |
| `scorecard/scores.ts` | Wording, filtering and sorting. Pure functions |
| `scorecard/Signals.tsx` | Scores by signal, and the same-races comparison |
| `scorecard/Sources.tsx` | The source line, for sources dated by day instead of time |
| `scorecard/Misses.tsx`, `Calibration.tsx`, `RaceTable.tsx`, `Method.tsx` | The other panes |
| `scorecard/scorecard.css` | The few rules `whitehall.css` doesn't have, all under `.wh` |
| `scorecard/fixture.ts` | 470 made-up races for tests only |

**Speed.** 470 rows are drawn as a plain table with memoised rows, and filtering runs on a deferred value so typing stays quick.

**Tests.** Pure functions are tested directly. Panes are rendered to HTML with `react-dom/server`, which needs no browser or new dependency. The whole screen is checked in Chromium with Playwright and made-up API answers.

## Constitution check

| Principle | How it is met |
|---|---|
| I. Nonpartisan | Same words and marks for each side. A test swaps the parties and expects only the labels to swap. Ties go to nobody. Default order is alphabetical |
| II. Numbers from code | Scores come from the server. The screen adds no score of its own |
| III. Prices are not forecasts | "Market price", venue and price type on every price. No advice |
| IV. Missing is not zero | "Not scored" with counted reasons. "No margin" and "No winner recorded" have their own words |
| V. Source and time | A source line under each pane, and a time beside each race's values |
| VIII. Mock data is labelled | `meta.isMockData` puts a notice at the top. Fixture names start with MOCK |
| Accessibility | Words and shape beside colour, a table beside the chart, real buttons and headings, 40px targets on a phone |
