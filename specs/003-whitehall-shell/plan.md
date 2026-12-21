# Plan: Whitehall's shell

## How

- **Routes.** `App.tsx` gives `pages/Whitehall.tsx` a single pathless layout route, with each address as a child. React
  Router keeps a layout route mounted while its children change, so the frame, the price stream and the alert stack live
  on across tabs. `features/whitehall/shell/routes.tsx` is the one list of address, title and screen.
- **The frame** (`features/whitehall/shell/`): `AppBar`, `FindBox`, `TabStrip`, `StatusBar`, `Alerts`, and `Shell`, which
  puts them together. What they say comes from pure functions with tests: `find.ts`, `feeds.ts`, `redirects.ts`.
- **Data.** No new requests. Results come from `useLiveResults`, prices from `useKalshiMarkets`, polls from the hooks the
  screens already use; each is shared through the same cache.
- **Old screens.** They keep their layout and their `wr-` class names. `warRoom.css` defines its `--wr-*` variables from
  Whitehall's tokens, so both themes follow. Colours that go to a canvas come from `war-room/mapColors.ts`, which reads
  the tokens and changes with the theme.
- **Removed:** `WarRoomShell`, `pages/WarRoom.tsx`, the clocks, `electionNight.ts`, `WarRoomBanner`, the IBM Plex import.

## Constitution check

| Principle | How this meets it |
|---|---|
| Nonpartisan and symmetric | Both parties get the same treatment; ties and unknowns get neither colour |
| Honest about what is missing | Loading, off, failed and "not recorded" are worded differently; no made-up zero |
| Every figure has a source and a time | "Record as of", and a status line per feed |
| Market prices are not forecasts | Labelled in the status line and wherever a price shows |
| Accessible | Links, a combobox, shapes as well as colour, 4.5:1 text, 40px targets on a phone |
| Nothing else breaks | All of it is behind the existing flag; old links redirect |

## Risks

- **Screens in shared files.** The old map (`war-room/map/`) belongs to the map work; its one old link is covered by the
  redirect until that merges.
- **The base map is dark.** The streets layer under the old map is a dark style. In light theme the frame hides it and
  draws the states on paper instead.
