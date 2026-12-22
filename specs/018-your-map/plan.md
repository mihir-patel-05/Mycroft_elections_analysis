# Plan: Your map

## How

In `CODE/src/features/whitehall/yourMap/`, with the screen in `screens/YourMapScreen.tsx`:

- **`picks.ts`** the map's shape, the places each mode asks about, and one brush stroke.
- **`address.ts`** reads and writes the address: `pres=D_CAME.R_TXME2`, `dem=jane-q-doe_IANH`, `sen`, `rep`, `dnom`, `rnom`, `mode`, and the list changes `dadd`, `radd`, `dcut`, `rcut`.
- **`count.ts`** electoral votes, Senate seats, states won, and the sentences. Electoral votes, district votes and the
  2024 result come from the simulator (`electoralVotes.ts`, `model.ts`).
- **`lists.ts`** adds people to a party's list and takes them off; **`names.ts`** makes keys and tells spellings apart as the backend's `presidential-field/names.ts` does. **`ListPanel.tsx`** is the pane.
- **`brushes.ts`** a name, fill and letters for each pick. **`yourMapLayer.ts`** turns picks into a layer for the shared map.
- **`saved.ts`** saved maps, after the simulator's `savedForecast.ts`.
- **`seats2028.ts`** (shared with the 2028 hub) the seats, holders, seats not up, and the sources, checked Dec 21, 2026.

The shared map is unchanged. Its tabs and state list are hidden here: there is one layer, and the grid replaces the list.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | Same wording, order rules and size for both parties; nothing starts filled in; ties go to nobody. Tests swap the parties and expect swapped answers |
| II Numbers from code | Counts are sums of the viewer's picks; no AI |
| III Market prices are not forecasts | None shown |
| IV Missing is not zero | Not filled in, toss-up, no seat up, unknown candidate and "not set yet" each have their own look and words |
| V Source and time | The picks, electoral votes, 2024 returns and Senate seats each name a source and date. **Exception:** the Senate list is a dated file in the code, not an ingested table |
| VII Privacy | Picks stay in the link and the browser. The screen says a pick is a prediction, never a vote |
| VIII Mock data | Test people are made up and never shipped |
| Feature flags | `VITE_FEATURE_2028`, with the rest of the 2028 view |
| Accessibility | Every state is a button with its pick in its name; changes are announced; letters and shapes back up colour |
