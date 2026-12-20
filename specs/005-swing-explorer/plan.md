# Implementation Plan: Swing explorer and place profiles

**Branch**: `p2/compare` · **Date**: 2026-12-20 · **Spec**: [spec.md](spec.md)

## How

Two React screens over reads that another piece builds: `GET /elections`, `GET /compare` and `GET /places/:id` (`docs/plans/phase-2-contracts.md`). No new dependency, no API change, no new flag: the screens sit behind `VITE_FEATURE_WAR_ROOM` like the rest of Whitehall.

- **The address is the state.** `compare/params.ts` turns the query string into settings and back. Unknown values fall back instead of failing.
- **One read per comparison.** The whole country is loaded once (about 3,200 rows) and filtered in the browser, so changing a filter needs no request.
- **Plain functions do the work,** each with tests: which pairs are allowed (`pairs.ts`), filtering, sorting and the summary (`rows.ts`), the map layer (`swingLayer.ts`), the chart's numbers (`scatter.ts`), a place's history (`history.ts`) and finding a place (`finder.ts`).
- **The table shows 50 rows at a time.** Paging keeps a real `<table>` that screen readers can count, and sorting only redraws 50 rows.
- **The chart is one SVG path per kind of dot,** so 3,100 dots stay quick.
- **The map** is the shared `WhitehallMap`. This piece passes it one extra layer and never touches MapLibre.

## Files

`CODE/src/features/whitehall/compare/`, `screens/CompareScreen.tsx`, `screens/PlaceScreen.tsx`.

## Constitution check

| Principle | How it is met |
|---|---|
| I. Nonpartisan | One scale with the same steps on both sides, one sentence for both directions, and a test that swaps the parties |
| II. Numbers from code | Margins and swings come from the API; medians and counts are plain functions with tests |
| III. Market prices | None shown |
| IV. Missing is not zero | Each reason has its own words, map pattern and count |
| V. Source and time | A source line under the map, table, chart and each place pane |
| VIII. Mock data | A "Test data" chip when the API says so |
| IX. One platform | Reads `/api/v1` only |
| Accessibility | Real tables, `aria-sort`, text summaries for charts, 40px targets on a phone |

No exceptions needed.
