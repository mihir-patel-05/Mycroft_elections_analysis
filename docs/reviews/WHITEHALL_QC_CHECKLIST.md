# Whitehall QC checklist

A hand check of Whitehall as it runs today, most important first. Written by Claude on Dec 24, 2026, from the live site and the code it runs (`c7878a46`, deployed Dec 23).

**How to use it**

- Open the `web` service's address (Railway, project Mycroft). No sign-in is needed. Paths below, like `/replay`, go after that address.
- Use a computer with Chrome for parts 1 to 7, then repeat a few on your phone (part 8).
- Tick a box when you see what it says. If you don't, write the path and what you saw under **Your notes** at the end.
- Figures are what the site showed on Dec 24 around 12:40 PM ET. A figure marked † can change when new data arrives, so a different number there isn't a failure by itself.
- Parts 1 to 8 change nothing for other people. Your picks, watchlist and theme stay in your browser. Part 9 (admin) can change live data.

**Short on time?** Do parts 1 and 2. They cover the numbers people will quote and the maps, which `Phase_dev.md` lists as not yet checked on the live site.

| Part | Area | Checks |
|---|---|---|
| 1 | The numbers are right | 11 |
| 2 | The maps draw and respond | 10 |
| 3 | Getting around | 8 |
| 4 | Replay and compare | 10 |
| 5 | Races, places, scorecard and signals | 11 |
| 6 | Election night and the simulators | 9 |
| 7 | The 2028 view | 8 |
| 8 | Phone, dark theme, keyboard and older pages | 7 |
| 9 | Admin dashboard | 4 |

---

## 1. The numbers are right

- [ ] **Home, seats** (`/`). House: Democrats 260, Republicans 175. Senate: Democrats 56, Republicans 44. The headline sentence says the same.
- [ ] **Home, count status.** The groups add up to 470: 2 certified†, 463 unchanged†, 5 unopposed.
- [ ] **One race against an outside source** (`/races/PA-07`). Bob Brooks 166,671 (56.3%), Ryan Mackenzie 129,431 (43.7%), D+12.6. Compare with Pennsylvania's own results page.
- [ ] **Two more races you know.** Pick one Senate and one House race and compare the winner, votes and margin with the state's results.
- [ ] **A runoff** (`/races/LA-05`). Reads "Republican win in a runoff, R+15.8", shows the runoff and the first round as separate tables, and says it is certified.
- [ ] **A ranked-choice race** (`/races/AK-SEN`). The page says which round its votes are from. The Races list shows D+4.4 and the Scorecard shows D+2.3, because the Scorecard uses first choices. Check that each screen makes that clear.
- [ ] **Compare, president** (`/compare`, "President 2020 to 2024"). 3,112 of 3,142 counties compared: 318 moved toward Democrats, 2,793 toward Republicans, 1 didn't move. Median 3.2 points toward Republicans.
- [ ] **Compare, House** ("House 2024 to 2026"). 235 of 435 districts compared, 181 left out as redrawn, 19 as not two-sided. Median 13.5 points toward Democrats.
- [ ] **A state profile** (`/places/PA`). 2024: Trump 50.4%, Harris 48.7%. 2020: D+1.2. Swing 2.9 toward Republicans.
- [ ] **Scorecard** (`/scorecard`, election night). Kalshi right in 427 of 450 races (94.9%), polls in 27 of 31 (87.1%). On the same 30 races, both got 26.
- [ ] **Every number says where it came from.** On Home, a race page and Compare, each pane has a source, and a date where one is known.

## 2. The maps draw and respond

I couldn't see any map: the browser I used can't draw them. Please give this part the most care.

- [ ] **Home map** (`/`). States draw in color within a few seconds, with a legend that matches.
- [ ] **Layers.** Go through Certification, Results, Market leader, Seat holder, Flip watch, Past results, Census and Tariff exposure. The colors and the legend change each time, and no layer leaves an empty map without saying why.
- [ ] **States, Districts, Counties.** Each one draws. A level that a layer doesn't have is switched off, not blank (Tariff exposure is by state only).
- [ ] **Zoom.** Plus, minus and the home button work. **AK**, **HI** and **48** jump to the right place.
- [ ] **Hover and click** (`/map`). Hovering names the place and its figure. Clicking a state opens its details beside the map.
- [ ] **Side panel** (`/map`). Brief, Demographics, Economy and Cost of living each load for the place you picked.
- [ ] **Shift-click** (`/map`). With one county picked, Shift-click a second in the same state. Both are included.
- [ ] **Colors match the numbers.** Pick five places on Past results and check that each color agrees with its figure. PA in 2024 should be Republican, R+1.7.
- [ ] **Flip watch, Senate.** 9 flipped and 26 held, 2 of those by under 3 points.
- [ ] **A shared map link.** Set a state and a layer, copy the address into a new tab. The same map opens.

## 3. Getting around

- [ ] **Every tab opens.** The result, Replay, Compare, Places, Map, Races, Scorecard, Signals, Election night, Simulator. Each highlights its tab and starts at the top of the page.
- [ ] **The view switch.** "2028 forecast" opens the 2028 hub with its own tabs. "Historical election analysis" takes you back.
- [ ] **Find box, race.** Type `pa-07`. It offers the House race and the district, and Enter opens the first one.
- [ ] **Find box, state and county.** `Ohio` offers the state and its Senate race. `Maver` offers Maverick County.
- [ ] **Find box, no match.** `zzzz` says nothing matches and suggests what to try.
- [ ] **A wrong address.** `/nothing-here` shows a not-found page, and `/races/PA-99` shows "Race not found" with a link to every race.
- [ ] **Old links.** `/war-room` opens Home, `/war-room/race/PA-07` opens that race, `/war-room/sim` opens the midterm simulator.
- [ ] **Footer and header.** The header shows "Record as of" and "2 of 470 certified"†. In the footer, a filled mark means current and a dashed one means late. News is not in this view's tabs, because it's switched off.

## 4. Replay and compare

- [ ] **Replay opens at the end** (`/replay`). It shows Dec 4, 12:48 AM ET, 468 of 470 called, House 260 to 173 with 2 going to runoffs, Senate 56 to 44.
- [ ] **Load time.** On normal wifi, the replay is ready within 3 seconds.
- [ ] **Play.** Move the slider to the start of the night and press Play. Seats, map and call log move together. Try ½× and 4×.
- [ ] **Step by call.** The next and previous call buttons move exactly one call at a time.
- [ ] **Keyboard.** Space plays and pauses, the arrow keys step, Home and End jump to each end.
- [ ] **Copy link to this moment.** Stop mid-evening, copy the link, open it in a new tab. It opens at the same minute.
- [ ] **Years without a replay.** 2024 and 2020 say there is no replay, with a link back.
- [ ] **Compare, change the elections.** Pick two others, then press Swap. Everything updates, and swapped or identical elections get a clear message instead of wrong numbers.
- [ ] **Compare, one state.** Choose Pennsylvania. The summary, map and table all narrow to it, and the state stays in the address.
- [ ] **Compare, table and chart.** Sort by swing, search for a county, then try Income and Degree under "Swing against a fact". Density is empty for now (see "Known gaps").

## 5. Races, places, scorecard and signals

- [ ] **Races list** (`/races`). 470 races. Filter by chamber, state and status, then clear. The count follows, and a copied address keeps the filters.
- [ ] **Race page, every section** (`/races/PA-07`). Each jump link lands on its section, and each section has content or says why not.
- [ ] **Race page, The night.** Drag the slider. Votes, margin, share counted and market price move together.
- [ ] **Race page, market history.** 7, 14 and 30 days each redraw the chart.
- [ ] **An unopposed race.** In Races, filter to unopposed and open one. It says so and shows no made-up margin.
- [ ] **Places** (`/places`). Find and open a state, a district (`PA-07`) and a county (Bucks). Each has people, past elections and its 2026 races.
- [ ] **Place tabs.** Brief, Demographics, Economy and Cost of living all fill in for a county.
- [ ] **Scorecard cut-offs.** Switch between election night and 1, 7 and 14 days before. The scores change, and so does the table.
- [ ] **Scorecard misses.** Kalshi's 23 misses open with "Show all", and TN-04 is the biggest at 98¢. A race name opens its page.
- [ ] **Signals, economy** (`/signals`). 14 tiles have a value and a date. Clicking one opens its history, and Escape closes it.
- [ ] **Signals, markets.** "Markets we follow" shows 2028 prices†, and both folded groups open.

## 6. Election night and the simulators

- [ ] **Election night** (`/night`). A note at the top says the night is over and links to the replay and Home.
- [ ] **Results board** (`/night`). Switch Senate and House and change the order. Race names open their pages.
- [ ] **Watchlist** (`/night`). Add `ME-SEN`, add `PA-08`, reload: both are still there. Adding `ME-SEN` again says it's already listed. Reset brings back the default.
- [ ] **Wall** (`/night/wall`). Change the columns, hide and move a tile under Edit tiles, reload: your layout stays. Full screen hides the header, and Escape leaves it. Then press Reset.
- [ ] **Live coverage** (`/night`). A video loads only after you press Watch live, and the outside links open the right channel.
- [ ] **Electoral college simulator** (`/simulator`). Starts at Republicans 312, Democrats 226. Drag the swing toward D: the count and the state list change. Reset returns to 312 and 226.
- [ ] **Call a state and a district** (`/simulator`). Give Pennsylvania to the Democrats: 245 to 293. Change ME-2 as well: one vote moves.
- [ ] **Midterm simulator** (`/simulator/midterms`). Starts from 2024 at Senate 46 to 54 and House 215 to 220. Switch to House and flip one district: one seat moves.
- [ ] **Keep a scenario.** Copy link opens the same scenario in a new tab. Save forecast is still there after a reload.

## 7. The 2028 view

- [ ] **2028 hub** (`/2028`). 684 days on Dec 24, one fewer each day. 538 electoral votes, 35 Senate seats (16 held by Democrats, 19 by Republicans), 435 House seats.
- [ ] **Senate list and calendar** (`/2028`). Spot-check three senators and three dates against the sources they link to.
- [ ] **Your map, start from 2024** (`/2028/map`). "Start from 2024's result" gives 226 to 312 and labels it as the actual 2024 result, not a prediction.
- [ ] **Your map, paint.** Choose a brush, paint on the map and with the state buttons, then Undo and Clear. The count follows each time.
- [ ] **Your map, all four maps.** Democratic nomination, Republican nomination, President and Senate each keep their own picks.
- [ ] **Your map, keep it.** Copy link opens the same map in a new tab. Save in this browser survives a reload, and Delete removes it.
- [ ] **Primaries** (`/2028/primaries`). 10 Democrats and 8 Republicans† under "Polled, not declared". Newest polls first, and choosing a state changes the list.
- [ ] **Not released yet.** Forecast, Scenarios, Paths to 270, Signal board, Track record and Election night say "Forecasting features will be released soon". News says it is waiting for its source. None shows a number.

## 8. Phone, dark theme, keyboard and older pages

- [ ] **Phone, Home and a race page.** Nothing runs off the side, the tabs scroll sideways, and text is readable without zooming.
- [ ] **Phone, maps.** You can pinch, drag and tap a state, and you can still scroll past the map.
- [ ] **Phone, tables.** Races, Compare and Scorecard tables scroll inside their own box.
- [ ] **Dark theme.** Press Dark, then open Home, Map, Replay, Scorecard and Your map. All text is readable, both parties are easy to tell apart, and the theme stays after a reload.
- [ ] **Keyboard only.** From Home, Tab through the header, tabs and a table. You can always see where you are, and "Skip to content" appears first.
- [ ] **Safari or Firefox.** Home, Map and Replay work the same in a second browser.
- [ ] **Older pages.** `/monitor`, `/classic`, `/elections/PA`, `/candidates`, `/voter-resources` and `/about` open. Decide whether each one should still be public (see "Things I saw", 6 and 7).

## 9. Admin dashboard

**These touch live data.** The first three only read or preview. I had no sign-in, so this part comes from the code and [`deploy-admin.md`](../plans/deploy-admin.md).

- [ ] **Sign in and out.** The certification panel lists 50 states. After signing out, going back doesn't show it again.
- [ ] **Preview a certification.** Open a state, enter its date and link, press **Preview**. It lists the changes and saves nothing.
- [ ] **Other panels load.** Presidential field, election news, live coverage and feature switches show their current settings.
- [ ] **Record one real certification**, only when you mean to publish it. Within a minute that state's races read "Certified" with the date and source, and Home's count goes up.

---

## Things I saw

Seen on Dec 24. Nothing here has been fixed.

1. **Four Texas counties are called cities.** Yoakum, Young, Zapata and Zavala read "city" in Compare and Places. The cause is the list in `backend/src/features/history/county-names.ts` (line 53).
2. **A wrong date on Election night.** Under Feeds, "Elections API" says "OK · Aug 8, 10:33 PM ET". The page hands over milliseconds where seconds are expected (`CODE/src/features/war-room/night/NightOps.tsx`, line 152).
3. **The House total differs between screens.** Home says 260 to 175. Election night and the wall say 260 to 173, 2 uncalled, with Democrats leading both. Those two are LA-05 and LA-06, which Republicans won in runoffs.
4. **Markets look open on Election night.** It says "Markets open 525" while the panels below say Kalshi's 2026 markets have closed. The 525 look like the 2028 markets. The control panels also go back to counting seats by who held them before the election, which can read as a result.
5. **Market history seems to have stopped on Dec 12.** Signals and `/monitor` both show 24-hour moves only up to Dec 12, 10 PM ET. That may be expected now that the 2026 markets are closed, but the 2028 markets have no movers either.
6. **The older pages still read as if the election is ahead.** They use the VoteInformed name, and `/monitor` says "No results feed" and counts 475 races where Whitehall has 470. `/early-vote` is still marked "Live".
7. **A button you can hardly read.** "Register to Vote" at the top of `/classic` is dark text on a dark background.
8. **Some source dates are a day early.** The 2024 presidential file reads "Feb 24, 2026, 7:00 PM ET" in Compare and "Feb 25, 2026" in Your map. The version is Feb 25.
9. **Results are marked late.** At 12:40 PM the footer said the last check was 7:25 AM. The code's default is one check every 6 hours, so the check may be on time and the mark too strict.
10. **Several names have no home state.** All 18 people on Primaries show "Home state not listed".

## Known gaps, so don't log these

- Only 2 of 470 races are recorded as certified, and no deadlines are entered. That is data entry in the admin dashboard.
- Population density is empty until its Census file is loaded.
- Nine past Louisiana races show no result.
- Some buttons on a phone are smaller than 40 pixels.

Most of these come from section 7.5 of [`Phase_dev.md`](../../Phase_dev.md).

## What I couldn't look at

- Every map: drawing, colors, hovering, clicking and zooming.
- Anything behind a sign-in: the admin dashboard and the research pages.
- A real phone, Safari, Firefox and real loading speed. I only looked at a narrow window.
- Most buttons. I opened the screens and read the code, but pressed very little, so expected results for clicks come from the code.

## Your notes

| Path | What I did | What I saw |
|---|---|---|
| | | |
