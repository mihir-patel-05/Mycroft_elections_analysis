# Feature Specification: Whitehall's shell

**Feature Branch**: `p2/shell` · **Created**: 2026-12-20 · **Status**: Draft

**Input**: `Phase_dev.md` section 4.4 and the prototypes `Main`, `System`, `PhoneHome` and `DarkReplay`. This is the
first part of F-09 (Whitehall's public release).

## What and why

The election is over, but the app still looks and reads like a control room waiting for it: a countdown clock, a dark
theme, its own private set of addresses under `/war-room`. Whitehall becomes the site's front door. It gets one frame
(title bar, search, tabs, status line) that stays put while the screens change, and the War Room's screens move into
it. Nobody should be able to tell which screens are old and which are new, and no old link may break.

## User scenarios

### Story 1: One app, one set of tabs (P1)

A visitor opens the site, lands on Whitehall, and moves between the result, the map, a race, signals and election night
with tabs that are ordinary links.

1. **Given** Whitehall is on, **when** I open `/`, **then** I see the result inside Whitehall's frame, with "The result"
   marked as the current tab.
2. **Given** any screen, **when** I choose another tab, **then** only the screen below changes: the frame, the live price
   connection and any alert on screen carry on.
3. **Given** a screen reader or a keyboard, **when** I open a page, **then** the first stop is "Skip to content", each tab
   is a link, and the current one is announced.

### Story 2: Old links still work (P1)

1. **Given** a saved link such as `/war-room/race/PA-07?from=x#polls`, **when** I open it, **then** I arrive at
   `/races/PA-07?from=x#polls`, and Back does not bounce me into the old address.
2. **Given** an address under `/war-room` that never existed, **then** I arrive at the home screen.

### Story 3: Light and dark (P1)

1. **Given** either theme, **when** I open any moved screen, **then** it uses Whitehall's paper, ink, blue and orange,
   with no dark boxes left on light paper, and all text can be read (contrast 4.5:1 or better).
2. **Given** I change the theme, **then** maps and charts change with the page, and the choice is kept next time.

### Story 4: Find anything (P2)

1. **Given** the search box, **when** I type `pa-07`, `Ohio`, `Maricopa` or `signals`, **then** I get the race, the state, the
   county or the tool, and can pick one with the arrow keys and Enter.

### Story 5: How fresh is this? (P2)

1. **Given** any screen, **then** the top says what time the record is from and how many of the 470 races are certified, and
   the bottom line says, in words and with a mark's shape, how fresh results, calls, prices, polls and certification are.

## Requirements

- **FR-001** With `VITE_FEATURE_WAR_ROOM` on, these addresses open inside one frame that is not rebuilt between them: `/`,
  `/map`, `/replay`, `/compare`, `/places/:id?`, `/races`, `/races/:code`, `/scorecard`, `/signals`, `/night`,
  `/night/wall`, `/news`, `/simulator`, `/simulator/midterms`, `/early-vote`.
- **FR-002** The pre-election monitor moves to `/monitor`; `/election-dashboard` goes there. With the flag off, every
  address behaves exactly as before.
- **FR-003** Every `/war-room/...` address goes to its new one and keeps its query string and hash. Nothing in the app
  links to an old address.
- **FR-004** Tabs: The result, Replay, Compare, Places, Map, Races, Scorecard, Signals, Election night, and News and
  Simulator when their own switches are on. Early vote can be reached by its address only.
- **FR-005** No countdown, and nothing that says polls are still to close. The site never sends a visitor to Election night
  by itself.
- **FR-006** The test-data band shows only when the API says its data is made up or a rehearsal.
- **FR-007** The certified count comes from the results on screen. When no race carries a certification, it says none has
  been recorded, not "0 certified".
- **FR-008** Party is always a shape as well as a colour. Prices are labelled market prices, not forecasts.
- **FR-009** At 390px wide nothing scrolls sideways except the tab strip and wide tables, and the current tab is in view.
- **FR-010** Each screen has its own page title, such as "Replay · Whitehall".

## Edge cases

- Results not connected, switched off, failed, or still loading: the status line says which. Each is worded differently.
- Prices delayed for more than 20 seconds: one line above the screen says so, with the time they are from.
- The Wall is switched off by an admin: `/night/wall` opens Election night.
- A race code that is not on the 2026 ballot: the race screen says so and links home.

## Out of scope

The new home (spec 009), race, replay, compare, places and scorecard screens; the new map; the rest of the
post-election wording (#191); domain, link previews and search-engine settings.

## Decisions

1. **Home shows the old Command view** until spec 009's home is ready; swapping it is one line in
   `shell/routes.tsx`. The same goes for the map and the race page.
2. **The election-night redirect and the site-wide election-night banner are deleted**, not left switched off by date.
   Both could only act before Nov 7, 2026.
3. **The map opens on results**, where it used to open on market leaders: the prices have settled, the result is the news.
   A link that names a layer still opens that layer.
4. **Party names are written in ink with a party mark** beside them. Whitehall's orange is too light for text on paper.
5. **Yellow means selected.** It is never used for text or as a warning colour.
6. **The installed app keeps its identity** (the manifest's `id` stays `/war-room`), so people who installed it get the new
   name and start page instead of a second app.
