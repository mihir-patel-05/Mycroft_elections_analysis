# Mycroft Whitehall prototype: the 2028 forecast (Phase 2C)

A clickable prototype of the forecasting features proposed in [`Phase_2C.md`](../../../Phase_2C.md). It uses the same shell, stylesheet and map as the [Whitehall prototype](../whitehall/README.md), and adds a view switch and nine forecast screens. It replaces nothing in `CODE/`.

**Clickable prototype:** [Mycroft Whitehall 2028 forecast prototype](https://claude.ai/artifact/QkV54n7swuVwcvFjceEg7G). It is private until shared from the page's Share menu.

Press Play on the first artboard. The tab strip moves between the forecast tools. The **View** menu in the app bar switches between "2028 forecast" (the new screens) and "Historical election analysis" (the existing screens, unchanged). The theme button switches light and dark.

**Every figure is invented**, and every screen says so. Candidates and nominees are shown by party and role, never by name. The prototype is drawn as it would look on Feb 15, 2028; the election-night screen as it would look on Nov 7, 2028.

## Screens

| # | Tab | File | Features | What you can do |
|---|---|---|---|---|
| 1 | Forecast | `Forecast.dc.html` | F-83, F-87, F-90 | Switch the model variant (default, polls only, fundamentals only, with markets) and watch every number change. Select a state on the map or in the table. Drag the two date sliders to see why the forecast moved between them |
| 2 | Scenarios | `Scenarios.dc.html` | F-85, F-91, F-92 | Call any of ten states for either side, shift the whole country, or apply a past year's polling miss. The result, the other states and the link all update. "Save as my forecast" adds a dated row. Call too many states and it says too few simulations match |
| 2b | Your map | `MyMap.dc.html` | F-99 | Fill in the map yourself in three modes: the Democratic nomination by state, the Republican nomination by state, and the general election. Pick a brush, then select states on the map or in the grid of state buttons; select a state again to clear it. Counts update as you go, and the general map is compared with the forecast |
| 3 | Paths to 270 | `Paths.dc.html` | F-86 | Switch sides. See the most common winning combinations of the seven closest states and which states are must-wins |
| 4 | Signal board | `Signals.dc.html` | F-88 | Forecast, poll average, market price and three ratings in separate columns. Filter to where they disagree; select a state to see all of them over time |
| 5 | Track record | `Track.dc.html` | F-89, F-93 | The live record (14 scored elections, misses included), backtests marked "tuned on" or "never seen", calibration, and the downloads. The live calibration chart is withheld for too few races |
| 6 | 2028 hub | `Hub.dc.html` | F-94, F-82, F-96 | The national environment with each part switched on or off, the calendar, Senate, House and governor races, and how the electorate has changed |
| 7 | Primaries | `Primaries.dc.html` | F-95 | Switch party, select a candidate, and drag the share of remaining delegates to see whether and when they reach a majority |
| 8 | Election night | `Night.dc.html` | F-97, F-98, #177 | Scrub from 6 PM to 2 AM. The live estimate and its range, the calls, the price, "what's still out" and the count milestones all follow |
| — | Shell | `Main.dc.html` | — | App bar with the view switch (2028 forecast, Historical election analysis), tab strip, feed status bar |
| — | Frames | `DarkForecast`, `PhoneForecast`, `PhoneScenarios` | — | The same app in the dark theme and at 390px |

Not drawn: the polling integration itself (F-80, the owner's design), the fundamentals method page (F-81), the Senate and House forecast (F-84) beyond a placeholder, and anything that needs accounts.

## How it works

- **`fc.js` is a mock model.** It holds invented margins for the 50 states, DC and the two split districts, and runs 4,000 seeded simulations with national, regional and state error. The scenario studio really does filter those simulations, so its answers are consistent with the forecast screen. It is a stand-in for the Python model, not a design for it.
- **The map is the Whitehall map** (`../whitehall/source/WhMap.dc.html`) with a Forecast layer, or the user's own picks, passed in as its extra layer. Small additions let that layer carry its own legend and tooltip; they are in `source/WhMap.forecast-layer.diff`.
- **The 2026 screens are copies** of the files in `../whitehall/source/` and aren't repeated here. Their tabs carry the live app's names (The result, Replay, Compare, Places, Races, Scorecard). The live app's Map, Signals and Election night tabs were built after that prototype and have no canvas screen, so they aren't in this one; Specials and Data are designed but not built.

## Files

- `source/`: the canvas sources for the new screens, `fc.js`, `canvas.json`, and the map diff. Like the Whitehall prototype's sources, they use the canvas's template format and don't open on their own.
- To rebuild the canvas: take `../whitehall/source/` (the stylesheet, the map, the source line and the eight 2026 screens), apply the map diff, add the files here, and upload them all under `project/`.
