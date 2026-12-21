# Implementation Plan: Election-night replay

**Branch**: `p2/replay` | **Date**: 2026-12-20 | **Spec**: [spec.md](spec.md)

## Summary

The browser loads the whole night once from `GET /api/v1/replay/2026` and works out any moment itself, so dragging the scrubber never waits for the network. A pure engine turns a time into a picture of all 470 races. Every pane reads that one picture.

## Approach

- **Engine** (`replay/engine.ts`): index each race's snapshots once, binary-search at a time, and reuse a race's last answer when nothing changed, so React can skip its row.
- **Axis** (`replay/axis.ts`): one time-to-position scale for the scrubber and every chart, so the moment lines up everywhere.
- **Transport** (`replay/useTransport.ts`): the moment, play, speeds and keys. The address is updated after the screen, at most once a second.
- **Map moment** (`replay/mapMoment.ts`): the engine's picture in the shape the F-17 map reads.
- **Charts** (`replay/Chart.tsx`, `replay/chartPaths.ts`): each series is drawn once, pale, and again dark, clipped at the moment. Moving the moment moves the clip and nothing is redrawn.
- **Loading:** the map's code, prices, one race's detail and the count load after the transport is on screen. Each has its own loading and error state.
- **Data:** React Query hooks from `api/client.ts`. No new dependency.

## Constitution check

| Principle | How it is met |
|---|---|
| I. Nonpartisan | Ties give no leader. A test swaps the party labels and expects the mirrored answer. Party marks differ in shape as well as colour |
| II. Numbers from code | Every figure comes from stored snapshots through tested functions. No AI |
| III. Prices are not forecasts | Labelled market price, Kalshi, hourly, with the hour. Separate marks, never a line |
| IV. Missing is not zero | Polls open, no votes, tied, unopposed, gap, not in the record and failed to load are separate states with words |
| V. Source and time | Each table row has its snapshot's time; each pane has a source line |
| VIII. Mock data labelled | Invented fixtures use made-up names and live only in tests. `meta.isMockData` shows a label |
| Accessibility, performance | Native slider with spoken time, keyboard control, 40px touch targets; timings measured and reported |

## Files

`CODE/src/features/whitehall/replay/` and `CODE/src/features/whitehall/screens/ReplayScreen.tsx`. Nothing else.

## Testing

Unit tests for the engine, axis, stepping, address, closest races, call log, count rows and map moment, on a seeded night of 470 invented races. A Playwright script checks the screen at 1440px and 390px in both themes, the keyboard, the address, and load time with a slowed processor and network.
- **Pacing** (`replay/usePaced.ts`): the clock and slider follow every frame; the panes follow together as often as the device can draw them. `useDeferredValue` was tried first and starved: on a phone at 4x CPU slowdown the panes changed once in a 240-frame drag, against 123 times now.

## Measured (production build, invented 470-race night)

- One moment worked out: 0.14 ms median, 0.22 ms at the 95th percentile.
- Scrubbing on a laptop with the F-17 map on screen: 8.3 ms median, under 10 ms at the 95th percentile, drawn by the GPU.
- Phone at 4x CPU slowdown: controls on screen in 2.5 s at 9 Mbps, and 5.0 s at 1.6 Mbps. The night itself is about 440 KB compressed, which is over 2 s of the slower figure.
