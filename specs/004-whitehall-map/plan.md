# Implementation Plan: The Whitehall map (F-17)

**Branch**: `p2/map` | **Date**: 2026-12-20 | **Spec**: [spec.md](spec.md)

## Summary

Keep the MapLibre set-up the app already has, share it, and put Whitehall's pane, layers and rules on top. Each layer's colouring is a pure function from data to a `LayerView` (a style and words for every place), so the rules are tested without a browser and the map only paints.

## How

| Part | File (under `CODE/src/features/`) | Job |
|---|---|---|
| Shared set-up | `election-monitor/map/mapEngine.ts` | Worker, map options, hatch image, fonts, label shapes. Taken out of `ElectionMap.tsx`, which now uses it and otherwise stays as it was |
| Basemap | `election-monitor/map/mapStyle.ts` | CARTO dark-matter and positron, the plain ground, and `mutedStyle`, which keeps only land, water, borders and cities |
| Painting | `whitehall/map/MapCanvas.tsx` | The only file that touches MapLibre. Lazy |
| The pane | `whitehall/map/WhitehallMap.tsx` | Tabs, geography, buttons, legend, notes, read-out, place list, source line |
| Rules | `whitehall/map/races.ts`, `layers.ts` | Results feed or moment → one reading per race → the seven `LayerView`s |
| Data | `whitehall/map/useLayer.tsx` | Loads only what the layer on screen needs |
| Address | `whitehall/map/useMapParams.ts` | Layer, geography and selection in the query string |
| Beside the map | `whitehall/map/PlaceIntel.tsx`, `screens/MapScreen.tsx` | The old intel panel's tabs; the screen |

**Fast repaints.** Shapes load once. A place's fill, pattern and outline are MapLibre feature state, and only places whose style changed are touched. Apart from the small price labels under the state codes, nothing in a scrub changes a source, a filter or a paint rule, which would send shapes back through the worker. Hatching is one layer per geography: stripes in the paper colour over the party's fill.

**Types.** `map/types.ts` only gains optional fields: `outline` on a style, `and` on a legend entry, `tag` on a place's words, `redrawn` and `tags` on a view; and `mark`, `alsoSelected`, `view`, `onView`, `pastYear`, `censusMetric` (with their callbacks) on the map. `onSelect` gets a second, optional argument for Shift-click.

## Constitution check

| Principle | How it is met |
|---|---|
| I. Nonpartisan | The same steps, words and patterns for every party. Ties go to neither. A test swaps the party labels and compares |
| II. Numbers from code | Every figure is a feed's or a file's |
| III. Prices are not forecasts | "Market price", Kalshi, price type and time, on the legend, tooltip and source line |
| IV. Missing is not zero | Separate states for missing, waiting, open, unopposed and no race, each in the legend and in words |
| V. Source and time | A source line on every layer, from the same data as the colours |
| VIII. Mock data | A test or mock feed is labelled on the map |
| IX. One platform | Reads `/api/v1` and the app's existing reads; no new endpoint |
| Accessibility | Keyboard, a place list, the read-out in words, patterns as well as colour |
| Performance | MapLibre in one lazy chunk; repaint budget measured |
