# Feature Specification: The Whitehall map (F-17)

**Branch**: `p2/map` | **Created**: 2026-12-20 | **Status**: Built, waiting for review

**Input**: F-17 in `PLAN.md` section 0.4, "The map" in `docs/prototypes/whitehall/README.md`, and `docs/plans/phase-2-contracts.md`.

## What and why

Every Whitehall screen that shows places uses one map: real state, district and county shapes that move and zoom, seven layers of colour, and the same legend, source line and read-out each time. The result page, the replay, Compare, the race page and the place page pass it a few settings and never touch the map library. The Map tab shows it at full height with what we know about the selected place beside it.

## User stories

1. **See where each race stands (P1).** I open Map and see the Senate by state or the House by district. Solid means called. Party hatching means leading, not called. *Test:* every race's colour, tooltip and read-out agree with the results feed.
2. **Ask another question of the same map (P1).** I switch between Results, Market leader, Seat holder, Flip watch, Past results, Census and Tariff exposure, and between states, districts and counties. A layer that can't show a geography stays in the strip, disabled, and says why.
3. **Follow the night (P1).** While the replay plays, Results, Market leader and Flip watch show the moment on the scrubber, with no visible lag.
4. **Read it without a mouse or without colour (P1).** I can reach, move and zoom the map from the keyboard, pick a place from a list, and read in words everything the colour says.
5. **Share what I see (P2).** The address holds the layer, geography, selection and view. Old `/war-room/map?...` links open the same view.
6. **Know the place (P2).** Beside the map I read the place's brief, demographics, economy, cost of living and news, and go to its profile.

## Requirements

**Layers**

- **FR-001** The map offers seven layers by three geographies, exactly as in the prototype's table. Results, Market leader, Seat holder and Flip watch: states (Senate) and districts (House). Past results and Census: all three. Tariff exposure: states.
- **FR-002** Hatching only ever means not counted, not called or not stored.
- **FR-003** Flip watch compares the result so far with the party that held the seat before Nov 3. It uses the gaining party's colour. Districts in states that redrew for 2026 are not compared, and the legend counts them.
- **FR-004** Market leader has three steps (90¢ or more, 75 to 90¢, under 75¢). It is labelled "market price", with the venue, price type and time, and says a price is not a forecast.
- **FR-005** Past results: President by state and county for 2000 to 2024, with a year picker; the 2024 House by district. Census: a measure picker, five equal-count bins. Tariff exposure: five bands. The last two use the neutral scale.
- **FR-006** A tie, in votes or in price, never takes a party's colour.
- **FR-007** Missing, waiting, polls open, unopposed, no race and failed-to-load look or read differently, and each says why.
- **FR-008** A screen can add one layer of its own. It comes first in the strip and works the same way.
- **FR-009** With `moment` set, the three layers about the night read only the moment. Changing it repaints 435 districts in under 30 ms.

**The map itself**

- **FR-010** Solid, hatched, waiting and dashed shapes work in both themes, and the colours come from `whitehall.css`.
- **FR-011** District layers about 2026 outline the ten redrawn states with dashes and say the shapes are 2024's. County layers say when the shapes are 2017's and that Connecticut is drawn with its former counties.
- **FR-012** With the basemap blocked, the shapes still draw on a plain ground.
- **FR-013** Drag, buttons, double-click, pinch, and Ctrl or ⌘ with scroll move the map. A plain scroll moves the page and shows a hint. On a phone one finger scrolls the page and two move the map.
- **FR-014** Arrow keys, + and − work when the map has focus. A labelled list selects any place. The read-out repeats the tooltip and links to the race page and the place profile. Only a new selection is announced.
- **FR-015** MapLibre stays in its own chunk and is fetched only when a map is on screen.

**The Map screen**

- **FR-016** The address keeps the parameters `useMonitorParams` reads. `useMapParams()` gives other screens the same (below).
- **FR-017** Beside the map: Brief, Demographics, Economy, Cost of living and News for the selection, and a link to its profile. Early vote stays hidden. The panel is `PlaceIntel`, which the place page can use too.

## The address

| Parameter | Holds | Left out when |
|---|---|---|
| `lens` | The layer: `results`, `leader`, `holder`, `flip`, `past`, `census`, `tariff`, or a screen's own layer | It is the screen's default |
| `layer` | The geography: `states`, `districts`, `counties` | It is the screen's default |
| `state`, `district`, `districts`, `counties` | The selection: `PA`, `07`, `07,08`, `42017,42091` | Nothing is selected |
| `pyear`, `cmetric` | The Past results year and the Census measure | The newest year; median household income |
| `lat`, `lon`, `zoom` | The view, once someone moves the map (Map screen only) | Nobody has moved it |
| `intel` | The tab beside the map (Map screen only) | Brief |

These are the War Room's names and meanings: in the address `layer` is the **geography** and `lens` is what Whitehall calls the **layer**. Screens use `useMapParams({ layer, geography })`, which hides that, so they can't mix the two up. It also reads the old `mode=odds&ooffice=house` pair, and removes it the next time the geography changes. `at`, `race`, `from`, `to`, `geo` and `place` belong to other screens and are never touched.

## Edge cases

- **Two candidates of one party** (nine California seats): coloured by that party. The lead is between the two candidates, not a Democratic-minus-Republican margin.
- **Runoff** (LA-05, LA-06): no winner, so hatched, and the read-out says the top two advance.
- **Unopposed with no votes printed** (FL-10): shown as called, with the reason there are no votes.
- **A county layer with no 2026 race:** the map shows Past results and says it moved. The address keeps the layer asked for, so going back to States brings it back.
- **Alaska by county:** "Alaska reports by state house district", never zero.

## Decisions

1. **With no `lens` in the address the map opens on Results.** The old screen opened on Market leader before the election. An old link that names a lens opens that lens.
2. **Market leader when Kalshi's markets have closed.** The live feed is empty since the election, so the layer shows the last stored hourly price before the first polls closed (6:00 PM ET, Nov 3, the scorecard's cut-off), and says so. It needs `/api/v1/replay/2026/prices`; without it the layer says there are no prices.
3. **Open House seats.** We only know which House seats were vacant, not which members did not run, so the paler step on the House map is "Vacant". Senate seats have both.
4. **Place labels.** State codes and district numbers are ours. The basemap adds cities when zoomed in, and nothing else.
5. **Switching theme** rebuilds the map in place and keeps the view.

## Out of scope

Boundaries for the 2026 districts (the Census Bureau has not published them), results by county, early vote, more layers, and removing the old map from `/monitor` and the War Room.

## Done when

Every layer and geography has been looked at in a browser in light, a sample in dark and at 390px; the basemap has been blocked; the replay budget has been measured; and the checks in `PLAN.md` section 7 pass.
