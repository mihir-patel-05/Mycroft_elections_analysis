# Mycroft Whitehall v3: product review and differentiating features

Written Dec 26, 2026. This is a product-manager review of Whitehall as it stands, and a set of feature ideas meant to make Whitehall different from the tools already in the market.

It does not replace `PLAN.md`. Feature IDs already on the plan (F-nn, #nnn) stay as they are. New ideas here use **V3-nn** so they can be specified later without colliding with the current list.

---

## 1. What Whitehall is today

Whitehall is Mycroft's U.S. election analysis tool. The live site is [Whitehall](https://whitehall-election-analysis-testing.up.railway.app/). It has two halves:

- **Historical election analysis.** The 2026 result, the election-night replay, compare, places, the map, race pages, the scorecard, and the older War Room screens (Signals, Election night, Simulator).
- **2028 forecast.** The hub, Your map, Primaries, and placeholder screens for the forecast itself.

The live record, checked Dec 26:

| Fact | What the site shows |
|---|---|
| House | Democrats 260, Republicans 175 |
| Senate | Democrats 56, Republicans 44 |
| Certification | 2 of 470 races certified; 463 unchanged since their last count |
| Replay | 908 frames, from the first polls closing to the last call (MN-01, Dec 4) |
| Scorecard | Kalshi market prices scored on 450 of 470 races, Brier 0.035, 427 called right. Poll averages scored on 31 of 470 |
| Compare | 3,112 of 3,142 counties compared for 2020 to 2024 President; median swing 3.2 toward Republicans |
| 2028 | 18 people on the field, all "polled, not declared"; Kalshi 2028 markets followed by state; forecast not released |

The product already looks like analyst software: dense panes, monospaced figures, a real map, sources and "as of" times on every number, and honest missing states ("No public polling", "Not scored", "Not set yet").

### What is actually built and working

**The 2026 analysis tool**

- The result, count status, and certification by state
- Election-night replay, with how the count came in (share of the *final* count, never civicAPI's `percent_reporting`)
- Compare any two elections the database holds, by state, district, or county, with a scatter of swing against education, income, or density
- A place profile for every state, House district, and county
- One page per 2026 race: result, certification, the night, county swing, signals at the cut-off, candidates, money, outside spending, polls, past margins, people
- A public scorecard of market prices and poll averages against who won
- Past results: President by county 2000 to 2024; Senate and House 1976 to 2024
- Signals: 2028 Kalshi markets, outside spending, FRED, national polls
- Simulators for the midterms and the electoral college, with a saved forecast in the browser

**The 2028 view, without a forecast yet**

- Hub: ballot, field, Senate seats and retirements, calendar
- Your map: nominations, President (including Maine and Nebraska districts), Senate
- Primaries: field and newest polls, shown as reported
- Forecast, Scenarios, Paths to 270, Signal board, Track record, Election night: "Forecasting features will be released soon"

**Under the glass**

- Locked Nov 3 record, append-only snapshots, Kalshi hourly prices and settlements
- FEC candidates, receipts, and Schedule E outside spending
- ACS demographics, FRED, gas prices, tariff exposure
- VoteHub polls and `polls-avg-v1`
- Market ticks and the daily signal archive (built; 2028 markets are being followed)

### What is still thin

These are product facts, visible on the live site, and they shape which v3 ideas are worth doing first.

- **Certification is almost empty.** 2 of 470 races. Deadlines are not recorded. The home page is honest about this, and the honesty is good; the missing record is the gap.
- **The 2026 result is still provisional.** Scorecard scores can still move.
- **County density is missing.** Compare says people per square mile is unavailable because land areas are not held.
- **2024 House vs 2026 House is often not comparable.** Ten-plus states redrew. The product already says so. A redrawn-district view would turn that warning into a feature.
- **Poll coverage is sparse.** 360 of 470 races had no public polling at the cut-off. The scorecard counts that. Most competitors hide it.
- **The 2028 field is a list of names.** Home state, declaration, and source links are mostly empty. Delegate totals are "Not set yet".
- **News is off.** 2028 news is pending connection.
- **The public face still has leftovers.** The share image still says VoteInformed. The live URL still says "testing".
- **The forecast half is a set of doors.** That is the right call until a model exists. It also means 2028 visitors currently get a hub, a blank map, and polls.

---

## 2. The market Whitehall is in

Election products cluster into five jobs. Most tools do one job well.

| Job | Who does it now | What they sell |
|---|---|---|
| **Call the race** | Decision Desk HQ, AP, networks, NYT | A winner, on the night |
| **Forecast the race** | Silver Bulletin (FLIPR), FiftyPlusOne, Split Ticket, The Economist, VoteHub, Race to the WH | A probability, a seat count, a map |
| **Rate the race** | Cook Political Report, Sabato, Inside Elections | Solid / Likely / Lean / Toss-up |
| **Price the race** | Kalshi, Polymarket | A market price |
| **Look up the race** | Ballotpedia, Dave Leip's Atlas, Daily Kos Elections, MIT Election Lab, OpenSecrets | Results, history, money, candidates |

After the 2026 midterms, the public conversation was about *who was right*: Silver Bulletin, FiftyPlusOne, Split Ticket, the markets. Nobody owns the job of **testing every claim against the record, in public, with the gaps counted**.

Whitehall already started that job with the scorecard. The rest of the product is the evidence those claims have to survive: the night as it happened, the swing by county, the money, the polls, the count.

### Where Whitehall is already different

1. **The night is a stored object.** Replay is not a news graphic. It is 908 stored moments, with gaps left as gaps, and a share-counted figure defined as votes then divided by the final count.
2. **Signals are scored, and unscored races are counted.** Kalshi 450 of 470. Polls 31 of 470. Coverage sits beside the score.
3. **One race page joins the result, the night, the swing, the money, the polls, and the people.** Split Ticket writes about a district. Ballotpedia lists it. Whitehall lets you work it.
4. **Missing is a state.** "No public polling" is not 0. An unopposed race is Unopposed. A gap in the feed is a gap.
5. **The 2028 map is the user's, and a pick is never a vote.** Your map already says this.

### Where Whitehall is not different yet

- It does not have a forecast, so it cannot sit next to Silver or FiftyPlusOne on the number people screenshot.
- It does not call races, so it cannot sit next to DDHQ on election night.
- It does not rate races, so it cannot sit next to Cook.
- Compare and the race page are powerful and still feel like tools for someone who already knows what swing is.
- The 2028 view has the shape of a forecast product and none of the numbers.

The v3 bet is therefore:

> **Whitehall is the place where an election claim is tested.** A forecast, a market price, a poll, a rating, a TV call, a "this county always goes the other way" story: each one is frozen, put next to the others, and scored against the record. The tools around that job are the product.

That is a different company from "another model" and from "another results site".

---

## 3. Rules these ideas keep

Every idea below stays inside the constitution.

- Nonpartisan. Same fields, same wording, same order for every party.
- Numbers from code. AI may explain a stored move with citations. It never produces a displayed number.
- Market prices labelled as prices.
- Missing is never zero.
- Every number has a source and a time.
- A user's pick is a prediction of the result, never a vote.
- Whitehall only. Markets, Money, legAI, and the rest of the suite wait.

Ideas that need accounts, a public API, or a leaderboard stored on the server wait for the suite, as `Phase_2C.md` already says. Browser and URL state is enough for most of v3.

---

## 4. The five flagship bets

These are the features that would make someone who already uses Silver, Cook, or the NYT map open Whitehall *instead*, for a job those tools do not do.

### V3-01. The Night Lab

**The job.** Answer, for any close race: when did the count actually tell us, when did the market move, when was it called, and what was still out.

**Why it is cool.** The NYT Needle estimates remaining vote on the night and then disappears. DDHQ calls the race. Nobody lets you *replay the disagreement* between the count, the call, and the market, county by county, on a locked record.

**What it does**

- One timeline per race: share of the final count, margin, Kalshi price, and the call, on one axis. This is the "call clock" already considered on Nov 26. Make it a first-class screen, not a footnote on the race page.
- A **mirage atlas**: for each state and county, the margin at 10%, 50%, and 90% of the final count, and the shift from 10% to final. The replay already computes pieces of this. The atlas is the national picture: where early votes and late votes pulled in opposite directions.
- **Reporting order.** For a chosen race, show which counties arrived first and how the lead changed as they did. "If the late counties had reported first" is a replay of the stored night, labelled as a reordering of the record.
- **When we knew.** For every race, the first moment the stored count's leader matched the final winner *and* the remaining vote could not have flipped it, given the final count. This is a fact about the record. It is not a call, and it is not a Needle.

**Builds on.** F-10, F-16, the locked record, hourly Kalshi prices. The live PA-07 page already has votes, margin, share counted, and market price on one night. The Night Lab is that pane, made into a tool, for every race.

**Why competitors cannot copy it quickly.** They would need the snapshots. Whitehall stored them.

**Effort.** M, once F-16 is solid. The call clock is S on top of the race night pane.

---

### V3-02. The Referee, inside Whitehall

**The job.** Be the public scoreboard of American election prediction.

**Why it is cool.** After 2026, every shop graded itself. Vote-Scope published a ranking and disclosed that it was on the list. Whitehall can be the shop that is *not* trying to win the ranking, and that still puts itself on it.

**What it does**

- Archive, daily, every public signal whose terms allow it: Kalshi (and later a second venue), poll averages, Cook / Sabato / Inside Elections ratings, and other models. F-50 is the capture. The Referee is the product on top of it.
- After each scored election (2027 specials, 2027 governors, 2028), one table: Brier or called-right, coverage, biggest misses, calibration. Ratings that are categories, not probabilities, are scored as categories and never forced into a fake probability.
- Whitehall's own forecast, once it exists, is a row on the same table, frozen daily, never edited.
- A **miss file** for every race a signal got wrong: what it said, what happened, and links to the night, the swing, and the money. The scorecard already lists biggest misses. The miss file is the page a journalist cites.

**Builds on.** F-12, F-50, F-88, F-89, #175. The 2026 scorecard is the prototype. It currently scores two signals. The Referee is the same idea with every signal the archive holds.

**Why this differentiates.** Silver sells a model. Cook sells judgement. Whitehall sells the exam.

**Effort.** M for the 2026 two-signal version (already live). L to add ratings and models, because each source's terms have to be checked. Start the archive now; missed days cannot be backfilled.

**Do not** build pollster letter grades. VoteHub already does that. Use their grades, or simple published weights, as `Phase_2C.md` already says.

---

### V3-03. The Race Autopsy

**The job.** For any 2026 race, especially the close ones, produce a structured postmortem a reporter can use without writing a spreadsheet.

**Why it is cool.** Split Ticket's district pieces are essays. Whitehall's race page is a dossier. The autopsy is the missing middle: a fixed set of questions, answered from stored numbers, the same way for every race.

**The questions, in order**

1. Who won, by how much, certified or not.
2. What the market and the polls said at 6:00 PM ET on Nov 3, and whether they were right.
3. How the night went: share counted over time, margin shift, when it was called.
4. Where the votes were: county swing from 2024 President, and from 2024 House where the lines match.
5. What the money was: receipts, cash, outside spending for and against, never netted.
6. What kind of place it is: population, income, education, and how those sit against the state.
7. What changed from the last unofficial count to certification, once certification exists.

**A worked example from the live site.** PA-07: Democratic gain, D+12.6. Kalshi 90¢ for the Democrat at the cut-off, right. Polls not scored, because only one pollster. Incumbent Ryan Mackenzie raised $5.6M; challenger Bob Brooks raised $11.6M. Outside money against Mackenzie $9.5M. The autopsy would put those facts in that order, with sources, and stop. It would not say the money caused the result.

**Builds on.** The race page already holds every input. The autopsy is a reading order and a permalink, plus a "copy the autopsy" block for newsrooms.

**Effort.** S to M. Mostly composition of screens that exist.

**Later.** The same template for 2027 specials and 2028 races, so the autopsy becomes a series.

---

### V3-04. The Join

**The job.** Put two facts that currently live on different screens onto one map, and count what you cannot join.

**Why it is cool.** The interesting 2026 stories are joins: ticket-splitting, money against the result, education against the swing, a redrawn district against the old lines. Compare already scatters swing against education. The Join makes named, citable views.

**Named views, each a map + table + one sentence of method**

| View | Join | Why it matters |
|---|---|---|
| **Ticket-splitting** | 2024 President vs 2026 House, by county | Already considered Nov 26. Bucks County went R+0.07 for President in 2024 and D+5.6 for House in 2026. That is a story Compare can tell and does not yet name. |
| **Money and margin** | Outside spending in the race vs the final margin, and vs the 2024 baseline | OpenSecrets has the money. Whitehall has the result. The join is the product. Never imply the money caused the margin. |
| **Education gradient** | County swing vs share with a bachelor's degree | The scatter exists. Name it, freeze the comparison, give it a permalink. |
| **Redrawn seats** | 2024 President on the old lines vs the new lines, then the 2026 result | Turns "boundaries changed; not comparable" into the analysis people actually want. Needs #162 for precinct reassignment; a county-overlap version can come first. |
| **Market vs money** | When the Kalshi price moved vs when a large independent expenditure posted | A timing join. Useful, and easy to overclaim. Show the two series. Do not write the cause. |

**Builds on.** Compare, the race page, Schedule E, ACS, F-11. Ticket-splitting and the education gradient can ship on data already held.

**Effort.** S per named view once Compare is the engine. Redrawn seats is L with #162.

---

### V3-05. The Open Forecast, as a workshop

**The job.** Publish a 2028 forecast that is simple, frozen, and scored, and then give people the workshop around it.

**Why it is cool.** The market is full of headline probabilities. Silver's FLIPR already has Lite / Classic / Deluxe. Split Ticket has district reads. Whitehall should not try to win 2027 on Brier score. It should win on **what you can do with the number**.

**What is already planned, and should stay the spine**

- F-81 lean, F-82 national environment, F-83 / F-84 simulation
- F-85 scenarios, F-86 paths to 270, F-87 model dials
- F-88 signal board, F-89 track record, F-90 why it moved
- F-99 Your map, F-91 polls-could-be-wrong, F-92 my forecast scored
- Rules: frozen runs, uncertainty shown, markets never blended in silently

**What v3 adds on top of that plan**

- **Matchup matrix (V3-06).** Every plausible Democratic nominee against every plausible Republican nominee, as a grid of electoral-vote ranges. Markets already list matchup contracts. Models rarely let you open the whole grid. In 2027 most cells will say "too little data", and that is the honest product.
- **What would have to be true (V3-07).** Inverse of the forecast. For a party to reach 270, which states are must-wins, and what swing from 2024 each remaining toss-up would need. Paths to 270 lists combinations. This states the *margin* each path requires.
- **Chamber coupling (V3-08).** From one simulation run: how often the House, the Senate, and the presidency go to the same party, and how often they split. The phase-2C implementation plan already wants one run to feed every office. This is the screen that makes that choice visible.
- **A forecast with a receipt (V3-09).** Every published run has a permalink, a version, an input hash, and a "cite this run" line. F-93 covers downloads. The receipt is what a newsroom pastes.

**Effort.** The planned 2C work is L. The four additions are S to M once F-83 exists.

---

## 5. More features worth building

These are smaller or later than the five bets. Each one uses something Whitehall already has, or something only Whitehall stored.

### The night and the count

**V3-10. Feed forensics.** A public page of the 2026 ingest: gaps, counts that went down, races where `percent_reporting` disagreed with the final count, calls whose time is "when we first saw it". Researchers and rival desks will cite a shop that publishes its own holes. Builds on F-16 and the snapshot log. Effort S.

**V3-11. Certification delta.** For every race, unofficial last count vs certified count, candidate by candidate, with the state's source. The race page already has a slot for this. Make it a national table: which certifications moved a margin, which moved a winner. Effort S, once F-13 is actually filled in. This is blocked on editors entering certifications.

**V3-12. Recount and runoff desk.** One list of every race that went to recount, contest, ranked-choice rounds, or runoff, with the first-round count, the later count, and the call. 2026 had Alaska ranked choice, Louisiana runoffs, and several sub-point House races. Ballotpedia lists them. Whitehall can show the count moving. Effort S.

**V3-13. Counting-rules book.** For each state: when polls close, whether mail ballots are counted before election day, when results usually reach 50/90/99%, from the 2026 record. F-98 ("when will we know") is the 2028 version. The book is useful in 2027, for specials, and it is the civic infrastructure behind the Night Lab. Effort S to M.

**V3-14. Classroom night.** Freeze the replay at a chosen minute. Hide the rest. Ask the room to say who leads and what is still out. Then play forward. Same record, labelled as a teaching view. Effort S. Useful for universities, and a distribution channel.

### Places and history

**V3-15. Analog finder.** Pick a county or district. Find the places whose 2020 and 2024 presidential margins, density, income, and education sit closest to it. Then show how those analogs voted in 2026. Already considered Nov 26. Compare and Places already hold the ingredients. Effort M.

**V3-16. Place twins that diverged.** Pairs of counties that looked alike in 2020 and 2024 and then split in 2026. The analog finder finds neighbours. This finds the exceptions, which are the stories. Effort M, after V3-15.

**V3-17. County benchmarks.** For a county, its margin against the state, against counties of similar education, and against its own history. Already considered Nov 26. Effort S.

**V3-18. Realignment strips.** For a state or county, every presidential margin from 2000 to 2024 as a strip, with the national margin subtracted, so the eye sees lean rather than wave. Daily Kos published a partisanship score in a spreadsheet. Whitehall can make it a place. Effort S. Presidential results before 2000, already planned in spec 019, make the strip longer.

**V3-19. Turnout vs persuasion, labelled as a decomposition.** Split a county's change in votes into "more votes cast" and "different margin", using votes cast, which Compare already shows. Do not call votes-cast a turnout rate until voting-age population is joined cleanly. The live Compare page already refuses to call it turnout. Keep that honesty. Effort S.

**V3-20. Geographic clusters.** Groups of counties that swung together in 2026, with the demographics they share. #170. Effort M, after the Python layer.

### Money, candidates, and the cycle

**V3-21. Late money.** Independent expenditures in the last 14 days, by race, next to the Kalshi price over the same days. Timing only. Effort S. The FEC sync already runs.

**V3-22. In-district money.** Share of itemized receipts from in-district, in-state, and out-of-state. #181. Small, and the data is in hand. Effort S to M.

**V3-23. Candidate residual, open method.** Result minus district lean minus national House swing, with incumbency shown separately. Split Ticket's WAR is the known version of this idea. Whitehall's version should be simpler, published, and scored, and should not use the WAR name. Effort M, after F-81.

**V3-24. Specials as the 2027 product.** F-14 is already planned, and it is the reason to visit before the 2028 primaries. Make each special a mini-autopsy: result vs 2024 presidential baseline, vs the last House result, vs any poll, vs any market. The overperformance index is the national line. Effort M to L, already on the plan. Do not let it slip.

**V3-25. 2028 field with receipts.** Every person on the field gets home state, status, date, and a source link. The live hub currently lists 18 names, all "polled, not declared", most with no home state. This is unglamorous and it is the difference between a tracker and a list. Effort S. Spec 016 already asks for it.

**V3-26. Primary polls as a disagreement board.** For each party, the newest polls side by side, with the spread across pollsters, and no average until the owner's F-80 design says so. The primaries page already refuses to average. Showing the spread is the next honest step. Effort S.

**V3-27. Delegate arithmetic, before a delegate forecast.** Once rules are published: delegates won, delegates left, share needed from here. F-95. A forecast of who wins the nomination comes last. Effort M.

### Forecast workshop, continued

**V3-28. Polling-miss library.** F-91, made concrete: apply the 2016, 2020, 2022, 2024, or 2026 state-level miss to the current map, and show which states flip. Needs historical polls. Effort M.

**V3-29. User dials, labelled as assumptions.** On Your map, a slider: "this nominee runs N points better than a generic nominee". The phase-2C implementation plan already describes this. It never changes Whitehall's forecast. Effort S after F-100.

**V3-30. Scenario permalinks.** A scenario is a URL, a date, and a methods box. Journalists cite scenarios. Give them something stable to cite. Effort S.

**V3-31. Live remaining-vote estimate, scored on 2026 first.** #177 and F-97. Before any 2028 night, publish the backtest: at 10 PM, midnight, and 6 AM on the 2026 record, what an open estimate would have said, and how it compared with the final count. An estimate, never a call. Effort L. The backtest is the differentiator; the live version is the payoff.

### Trust, citation, and distribution

**V3-32. Citable numbers.** Every published figure gets a permalink that includes the dataset version and the "as of" time. Already considered Nov 26. F-07's DOI work is the dataset version of this. Effort S to M.

**V3-33. As-of time travel.** Any Whitehall page as of a past date. #179. The constitution already requires append-only history so this is possible. Effort M.

**V3-34. Newsroom kit.** Embeddable replay moment, scorecard row, county swing, and autopsy, each with source and time. #198 and #179. This is how Whitehall becomes a source other people cite. Effort M.

**V3-35. Correction ledger as a public page.** F-05 and F-07. A number that changed is a feature if the old value, the new value, and the reason stay visible. Effort S, already planned for the Feb 26 release.

**V3-36. Share images that tell the truth.** A replay moment, a scorecard miss, a Your-map electoral count, each with the source line baked in. The current share image still says VoteInformed. Fix that with F-09, then make share images a product. Effort S.

---

## 6. What would make the current product feel finished

These are not v3 differentiators. They are the floor. A differentiating feature sitting on a half-certified record will not be trusted.

1. Enter certifications and deadlines in admin (F-13). The live home page currently says no state has certified every federal race.
2. Finish the public release: domain, `/data`, CSV, trust pages, DOI (F-09, F-03, F-15, F-05, F-07).
3. Replace the VoteInformed share image and the "testing" hostname.
4. Load county land areas so density exists. Compare already asks for it.
5. Fill the 2028 field: home state, status, source.
6. Keep capturing 2028 market ticks and the daily archive. That data dies if it is not stored.
7. Turn 2028 news on only when the Apify token and the scraper choice are real. A pending-connection tab is better than a thin feed.

---

## 7. What not to build

These would spend the difference Whitehall has.

- **A black-box model whose selling point is a cleverer probability.** The field already has Silver, FiftyPlusOne, Split Ticket, VoteHub, and the markets. Whitehall's model should be small, open, and scored.
- **Race calls.** civicAPI's desk calls. Whitehall stores the call and says who made it. Keep that.
- **Pollster ratings.** VoteHub's scorecards exist. Use them or ignore them. Do not start a multi-year ratings project.
- **A precinct warehouse.** Pull precincts only where redistricting needs them (#162).
- **Betting tools, payout calculators, trade ideas.** Markets stay a signal.
- **A chatbot as the product.** Ask-the-race can come later, cited and signed-in. The Night Lab and the Referee are the product.
- **Ideology indexes, "threat" scores, ranked news by outlet.** The constitution already forbids this.
- **The rest of the Mycroft suite.** Markets, Money, and Referee-as-its-own-app can wait. The Referee *job* belongs inside Whitehall now, because the scorecard is already there.
- **Scorecard by time horizon** (90, 30, 7, 1 days). Rejected Nov 26. Leave it rejected unless the owner reopens it for F-89.
- **Anything that stores a user's picks on the server** before suite accounts.

---

## 8. A sequence that respects the current plan

The Feb 26, 2027 public release still comes first. v3 ideas that need a forecast wait for Phase 4 and 2C. v3 ideas that use the 2026 record can start as soon as the release work allows.

| When | Build | Why then |
|---|---|---|
| **Now, with the release** | Certification entry, citable numbers, share images, 2028 field receipts, keep the archive running | Trust and data that cannot be backfilled |
| **Release to April 2027** | Night Lab (call clock, mirage atlas, when we knew), Race Autopsy, ticket-splitting view, education-gradient permalink, feed forensics, counting-rules book | Uses the 2026 record. No model required. This is the off-year product besides specials |
| **March to June 2027** | Specials tracker (F-14), Referee archive of ratings and models, analog finder, money-and-margin view | 2027 needs a reason to visit. Specials and the Referee are that reason |
| **July 2027, first forecast** | Open forecast, matchup matrix, paths, signal board, forecast receipts | The planned 2C.2 spine, plus the workshop screens |
| **Late 2027** | Scenarios, model dials, user maps scored against 2027 races, candidate residual | The model now has something to be scored on |
| **2028** | Redrawn-seat forecast, polling-miss library, remaining-vote backtest, live night | The night tools Whitehall stored 2026 to build |

If time is short, keep, in order: the Night Lab, the Race Autopsy, the Referee, specials, and the open forecast with receipts. Those five are the product. The rest is depth.

---

## 9. How to tell v3 worked

Whitehall is different when these sentences are true:

1. A reporter covering a close 2026 race can open one autopsy and cite every number.
2. A researcher can replay when a state reached 90% of its final count, and see the margin at that moment.
3. After the next scored election, every major signal sits on one table, with coverage and misses, including Whitehall's own forecast.
4. A 2028 visitor can paint a map, open a matchup, and see where that map disagrees with the frozen forecast, without being asked how they will vote.
5. A number copied from Whitehall still has its source, its time, and its version a year later.

If those five are true, Whitehall is no longer a results site with extra tabs. It is the instrument the rest of the market gets checked against.

---

## 10. Idea index

| ID | Name | Flagship | Needs a forecast | Effort |
|---|---|---|---|---|
| V3-01 | Night Lab | Yes | No | M |
| V3-02 | The Referee, inside Whitehall | Yes | No for 2026; yes to score our model | M to L |
| V3-03 | Race Autopsy | Yes | No | S to M |
| V3-04 | The Join | Yes | No | S per view |
| V3-05 | Open Forecast workshop | Yes | Yes | L |
| V3-06 | Matchup matrix | | Yes | M |
| V3-07 | What would have to be true | | Yes | S to M |
| V3-08 | Chamber coupling | | Yes | S |
| V3-09 | Forecast with a receipt | | Yes | S |
| V3-10 | Feed forensics | | No | S |
| V3-11 | Certification delta | | No | S, after F-13 |
| V3-12 | Recount and runoff desk | | No | S |
| V3-13 | Counting-rules book | | No | S to M |
| V3-14 | Classroom night | | No | S |
| V3-15 | Analog finder | | No | M |
| V3-16 | Place twins that diverged | | No | M |
| V3-17 | County benchmarks | | No | S |
| V3-18 | Realignment strips | | No | S |
| V3-19 | Turnout vs persuasion | | No | S |
| V3-20 | Geographic clusters | | No | M |
| V3-21 | Late money | | No | S |
| V3-22 | In-district money | | No | S to M |
| V3-23 | Candidate residual | | Lean (F-81) | M |
| V3-24 | Specials as the 2027 product | | No | M to L |
| V3-25 | 2028 field with receipts | | No | S |
| V3-26 | Primary-poll disagreement board | | No | S |
| V3-27 | Delegate arithmetic | | No | M |
| V3-28 | Polling-miss library | | Yes | M |
| V3-29 | User dials | | Yes | S |
| V3-30 | Scenario permalinks | | Yes | S |
| V3-31 | Remaining-vote estimate, backtested on 2026 | | Night model | L |
| V3-32 | Citable numbers | | No | S to M |
| V3-33 | As-of time travel | | No | M |
| V3-34 | Newsroom kit | | No | M |
| V3-35 | Correction ledger | | No | S |
| V3-36 | Share images | | No | S |

Already on the plan and still the right ideas: F-14 specials, F-16 count timing, #162 redistricting, #177 remaining vote, #179 as-of and embeds, #181 money geography, F-80 to F-99. v3 does not replace them. It names the product they add up to, and it adds the screens that make Whitehall hard to substitute.

---

## 11. Second opinion on v3

*Dec 26, 2026. These are recommendations for discussion. Sections 1–10 and the release plan stand as written.*

**I would build the Race Autopsy first, use it for every 2027 special, and make the Night Lab the reason to open the evidence behind it.** Those three investments serve the same reader. A reporter on deadline needs the result, a fair comparison and a source they can send to an editor. When the editor asks how the lead changed, the reporter should be able to open the exact stretch of the count that answers the question.

The biggest gap I see in the proposal is between the promise in section 2 and what a visitor can actually do. Whitehall says it tests claims, but a reader who hears “this county always picks the statewide winner” still has to inspect a table and do the checking. **V3-37 below is the first new idea I would try.** I would give it a slot ahead of the matchup matrix, analog finder or a new map.

### Where I would spend the next release cycle

| Priority | What I would ship | What I would leave out |
|---|---|---|
| Protect the February release | Finish the work in section 6. Start V3-32 and V3-35 with race results. A copied margin should carry the contest, round, status, source, time and dataset version. | Waiting for every figure on every screen to have a permanent link. |
| First product improvement | **V3-03** as a short, printable summary at the top of the existing race page. Lead with the result, what changed and the best valid comparison. Link each statement to its evidence. | A second race page or seven more panels. The current page already has thirteen sections. |
| Before the first covered special | **V3-24** using that same summary. Publish the election date and comparison rules in advance. After the count, update the result and keep the original baseline visible. | A national trend line until readers can inspect which contests qualify and how much each one moves the line. |
| First deep dive | **V3-01 + V3-10** together. Let a reader jump to a lead change, inspect the counts on either side and see any gap or correction. Link directly to that interval. | The national atlas and hypothetical reporting orders until we know which races have usable county histories. |
| As the archive grows | **V3-02** inside the scorecard. Start with a miss a reader can investigate, the original published claim and the result used to grade it. Keep the existing same-races comparison prominent. | An overall winner across different kinds of predictions. A categorical rating and a numerical probability make different claims. |

If time gets tight, protect the special election deadline and trim the Night Lab. The 2026 replay will still be there in June. The chance to publish an honest pre-election comparison for a special ends when its returns start coming in.

### Four changes I would make before writing specs

1. **Rename “When we knew.”** The final count was unknowable on election night. A useful question is “When did the lead last change in the recorded count?” Show the last observed leader before the change and the first observation after it. If the feed went quiet, give the interval. If the first snapshot already shows the eventual winner and the lead holds, say exactly that. Keep the desk's call and the time Whitehall first saw it separate.
2. **Drop “ticket-splitting” from V3-04.** Compare [already offers this pair](CODE/src/features/whitehall/compare/pairs.ts). A 2024 presidential result and a 2026 House result come from different elections with different voters. Call it “How the county voted for two offices.” Even on the same ballot, aggregate totals alone cannot tell us who split their ticket. Keep the education view as a saved example in Compare.
3. **Check the geography before promising a baseline.** The [race page logic](CODE/src/features/whitehall/race/swing.ts) uses whole-county House totals for split counties and documents the lack of 2024 House results by county. A district comparison needs matching lines. For a special, show the prior House result where valid and withhold a presidential district comparison until results on those lines exist. A county overlap map can illustrate the boundary change without estimating votes.
4. **Keep hindsight out of V3-31.** The [replay](CODE/src/features/whitehall/replay/count.ts) divides by the final count. A historical test of a live estimate must hide that denominator, later corrections and every update Whitehall had yet to receive. Test on races held out of development, compare with a simple baseline and publish how often the interval contained the final total. Treat one night's results as preliminary.

## 12. What I would keep, defer or cut

These decisions cover the rest of the index. A feature can earn a place inside an existing page without earning a tab of its own.

| Decision | Ideas | Why |
|---|---|---|
| Build with the underlying data | **V3-11, V3-12** certification changes and exceptional contests | Show a result's history on the race page first. A correction, a recount, a ranked-choice round and a runoff mean different things. Keep separate rounds distinct. A national desk needs someone responsible for updates. |
| Do the small editorial work now | **V3-25, V3-36** field sources and sharing | Fix the outdated default image and source every candidate status. Custom graphics can wait until a copied link reliably opens the cited result. |
| Best small additions to Places | **V3-17, V3-18, V3-19** benchmarks, lean and vote change | Start with county versus state and the historical strip. Label the decomposition “votes cast and margin.” Aggregate returns cannot identify persuasion or how many people changed their vote. |
| Build when the inputs support them | **V3-26, V3-27** primary polls and delegates | Compare polls with similar dates, electorates and candidate lists. Show the delegate arithmetic once the rules and remaining eligible delegates are known. |
| Keep the forecast focused | **V3-05, V3-09, V3-30** forecast, receipts and links | Publish the frozen run and track record first. Each scenario link should reopen its original run and assumptions even after a model update. |
| Add after the model works | **V3-07, V3-08, V3-28** paths, chamber outcomes and polling misses | Show which states are necessary under the selected assumptions. Joint outcomes need shared simulation draws. Reuse historical errors only where office and geography match. |
| Pilot cheaply | **V3-13, V3-14** counting rules and classroom replay | Try one state and one lesson. Separate a sourced legal rule from how quickly votes arrived in 2026. A single election cannot tell us what usually happens. Hide final-count percentages during the lesson. |
| Wait for evidence of demand | **V3-15, V3-16, V3-20** analogs, twins and clusters | A change in the weight on density can change the “twin.” Let readers try transparent filters and benchmarks first. Revisit if they keep assembling the same peer groups. |
| Narrow the money features | **V3-21, V3-22** late spending and donor geography | A dated spending list belongs on the race page. Distinguish spending dates from filing dates. Start with state totals for itemized receipts and show the unclassified share. ZIP codes can cross district lines. |
| Cut from this cycle | **V3-06, V3-23, V3-29** matchup grid, candidate residual and nominee dial | Sparse matchups make a poor landing page. An unexplained margin invites readers to credit the candidate for everything the model missed. A nominee dial suggests precision we cannot defend yet. |
| Wait for a specific use case | **V3-33, V3-34** site-wide time travel and embeds | Reopening one published result is more urgent than reconstructing every historical screen. Build the first embed with a newsroom willing to publish it and test how corrections reach readers. |

## 13. Four additions I would try

### V3-37. Check a claim about a place

**Start here.** On a county page, ask “Has this county picked the statewide presidential winner every time since 2000?” Show one row per election, put exceptions first and link to both results. Let the reader change the start year. Keep the full span visible so a conveniently chosen start date is easy to spot.

One counterexample settles an “always” claim. If there are no counterexamples but a year is missing, the answer is “Matched in every year we could check,” with the missing year named. Handle ties and boundary changes explicitly. A shared link preserves the question, date range and data version.

**First test.** Give someone a county with one exception and ask them to disprove the headline and send the evidence. If they can do it directly from Places, add a second question about whether the county consistently voted to one side of the state.

### V3-38. Where did the winning margin come from?

A county can swing sharply and contribute very few votes to the final margin. Give the Race Autopsy a table that answers the question in votes. Start with one two-candidate statewide race. In each county, subtract the statewide runner-up's votes from the statewide winner's votes. Keep negative contributions visible.

**Illustrative example.** Three counties contribute +8,000, −6,500 and +500 votes. The statewide margin is +2,000. A reader can see how a large local lead almost disappeared elsewhere. A map of county winners alone loses that story.

**First test.** Reconcile each candidate's county sum against the same round and version of the statewide result. Show any unallocated votes separately. Withhold the breakdown if the records conflict. Never substitute whole-county totals for a district's share.

### V3-39. Does one special change the story?

Before putting a national overperformance figure on the home page, let readers see how much it depends on one contest. Recalculate the published measure leaving out each eligible race in turn. Show the range, name the most influential race and link to its summary. Keep the full result alongside every variation.

**First test.** If removing one race reverses the direction of the headline, say so next to the figure. If only one race qualifies, show the race alone. Even a stable result describes the specials held so far, which are a selective sample of seats.

### V3-40. Check an old citation

An editor opens a Whitehall link from a draft after certification. The page should answer “Can I still print this sentence?” Show the cited figure alongside the current one, identify whether the winner, margin or status changed, and offer an updated citation. Preserve the original link.

**First test.** Start with a race certified at exactly the unofficial totals. The editor should see “Vote totals unchanged. Status changed from unofficial to certified.” Then try a corrected total that changes the margin but leaves the winner intact. This gives the public correction ledger a practical use at the moment someone needs it.

## 14. How I would decide what earns more work

Before adding another screen, try three tasks with a few reporters, researchers or students using the current product, then repeat them with the proposed changes on comparable races.

| Task | What counts as success |
|---|---|
| File a short result from a race with incomplete data | The reader cites the correct margin and status, and can explain why a comparison is unavailable. |
| Explain a lead change across a gap | The reader gives the observed interval and distinguishes it from the call time. |
| Check a county's supposed streak | The reader finds the exception or qualifying gap and shares a link another person can verify. |

Record time to a correct answer, errors and whether a second reader can reproduce the answer from the link. If people get faster but start describing provisional results as certified or inferred behavior as fact, revise the wording before expanding coverage.

**My first choice for a new feature is V3-37. My first choice for engineering time is V3-03 with a reliable citation.** The first shows what makes Whitehall different. The second pays off on every race, including the next special.

---

## 15. Feature priorities by tier

These tiers rank all 40 ideas by how much they help readers understand an election, investigate a claim or verify a result. **Tier 1 defines the product.** The build order at the end accounts for deadlines and dependencies. The release commitments in [PLAN.md](PLAN.md) still stand.

### Tier 1 — Must build

| Rank | ID | Feature | Why it belongs at the core |
|---|---|---|---|
| 1 | V3-03 | **Race Autopsy** | Give readers a short, printable account of the result, what changed and which comparisons hold up. Link each finding to the evidence. |
| 2 | V3-01 | **Night Lab** | Use the archived snapshots to show when the lead changed, which counties reported and when the desk called the race. |
| 3 | V3-24 | **2027 Special Elections Tracker** | Give readers a reason to return throughout 2027. Publish each comparison before the count starts and revisit it after the result. |
| 4 | V3-02 | **The Referee** | Let readers compare predictions on the same races, see how many each source covered and investigate the misses. Include Whitehall's own forecast. |
| 5 | V3-37 | **Check a Claim** | Answer questions like “Has this county always picked the statewide winner?” Put exceptions and missing years in plain sight. |
| 6 | V3-05 | **Open Forecast** | Give readers a 2028 forecast they can explore, with visible assumptions, uncertainty and a public track record. |
| 7 | V3-32 | **Citable Numbers** | Let a reader copy a result with its source, time, status and version, then reopen exactly what they cited. |
| 8 | V3-38 | **Where Did the Winning Margin Come From?** | Show how each county added to or subtracted from the statewide winning margin in votes. Reconcile the breakdown with the result. |

### Tier 2 — Strong features worth investing in

| ID | Feature | What it adds |
|---|---|---|
| V3-04 | The Join | Save useful comparisons in Compare. Start with education and swing, then show how redrawn boundaries affect comparisons. |
| V3-07 | What Would Have to Be True | Show which states a path to 270 requires and how far their margins would have to move under the selected assumptions. |
| V3-08 | Chamber Coupling | Use the same simulation draws to show how often control of the presidency, House and Senate splits. |
| V3-09 | Forecast with a Receipt | Give each published run a permanent link, model version and record of its inputs. |
| V3-10 | Feed Forensics | Flag missing updates, falling vote totals and calls for which only the first observation time is known. |
| V3-11 | Certification Delta | Show which candidate totals, margins or winners changed between the last unofficial count and certification. |
| V3-17 | County Benchmarks | Put a county's result beside its state's result and its own history. |
| V3-18 | Realignment Strips | Show how a place's presidential margin relative to the national margin has changed across elections. |
| V3-28 | Polling-Miss Library | Let readers apply a historical polling error to a current map where office and geography match. |
| V3-31 | Remaining-Vote Estimate | Test on the 2026 record using only information available at each moment. Publish the errors before using it live. |
| V3-39 | Does One Special Change the Story? | Recalculate the national trend without each qualifying race in turn. Flag any race whose removal reverses the headline. |
| V3-40 | Check an Old Citation | Put the cited result beside the current one so an editor can see whether the figures, winner or status changed. |

### Tier 3 — Supporting features

Build these into existing screens. **Candidate sourcing and the correction ledger belong in the early release work** even though neither needs a new navigation tab.

| ID | Feature | Where it belongs |
|---|---|---|
| V3-12 | Recount and Runoff Desk | Add filters to the race list and show each round separately on the race page. |
| V3-13 | Counting-Rules Book | Link the Night Lab to sourced state rules and label observed reporting times by election year. |
| V3-14 | Classroom Night | Give Replay a teaching mode that hides later returns and final-count percentages. |
| V3-19 | Votes Cast and Margin Decomposition | In Compare, separate the effects of changes in vote volume and margin. Individual voter choices remain unknown. |
| V3-21 | Late Campaign Spending | List late expenditures on the race page with separate spending and filing dates. |
| V3-22 | Donor Geography | Start with state-level shares of itemized receipts in the money panel. Show the unclassified share. |
| V3-25 | 2028 Candidate Field with Sources | Add home state, dated status and a source link to each field entry. |
| V3-26 | Primary-Poll Disagreement Board | Place comparable surveys side by side on the primaries page. |
| V3-27 | Delegate Arithmetic | Show delegates won, delegates left and the share needed once the rules are available. |
| V3-30 | Scenario Permalinks | Reopen a scenario with its original forecast run and assumptions. |
| V3-33 | Historical As-Of Views | Extend versioned race citations to other pages as readers need them. |
| V3-34 | Newsroom Kit | Pilot an embeddable result with a newsroom and test how readers see corrections. |
| V3-35 | Correction Ledger | Link a corrected result to the earlier value, the change date and the reason. |
| V3-36 | Share Images | Update the default branding first, then generate previews that preserve the cited result's status. |

### Tier 4 — Deprioritize for now

| ID | Feature | Why it can wait |
|---|---|---|
| V3-06 | Matchup Matrix | Sparse polling would leave too many speculative or empty cells. |
| V3-15 | Analog Finder | Small changes in how demographics and past results are weighted can change the closest match. Try transparent benchmarks first. |
| V3-16 | Place Twins That Diverged | The story depends on being able to explain why the two places qualified as similar. |
| V3-20 | Geographic Clusters | Wait until readers repeatedly assemble the same groups of counties and can explain what they need from them. |
| V3-23 | Candidate Residual | Readers could mistake everything the model missed for a measure of candidate quality. |
| V3-29 | Nominee Sliders | A precise adjustment for a hypothetical nominee would imply more evidence than we have. |

### Recommended build order

1. **Race Autopsy with Citable Numbers.** Start with one result a second reader can reopen and verify.
2. **2027 Special Elections Tracker.** Reuse the summary and publish the baseline before the first covered special. If the date is close, trim the first summary to protect that deadline.
3. **Night Lab with Feed Forensics.** Let readers share a lead-change interval with any gaps clearly marked.
4. **Check a Claim.** Start with one county question and a link to every election used to answer it.
5. **The Referee.** Start collecting permitted records now. Expand the scorecard as comparable forecasts and results accumulate.

Keep **Open Forecast** development moving in parallel under the existing 2028 plan. Add the **county contribution breakdown** to Race Autopsy once the county totals reconcile with the statewide count for the same round and version.

---

## 16. V3-41. Forecast Watch for the 2028 presidential race

**Proposed Tier 2 addition.** A reader sees a debate headline and a new poll on the same morning. Did the poll reach anyone after the debate? Has Whitehall published a forecast since then? Forecast Watch should answer both questions from the bottom of the page.

### What the reader sees

On the 2028 hub, Primaries and Forecast, put one quiet, expandable line just above the [data status bar](CODE/src/features/whitehall/shell/StatusBar.tsx). Show the newest relevant event for the page. Keep it still while someone reads. Let them step through earlier alerts, open the evidence or dismiss the strip for the session. On a phone, use a two-line summary that opens a bottom sheet.

> **MOCK · General election** · Presidential debate ends · **Awaiting new polling** · Details ↑

Opening **Details** shows the event time and source, the specific question it raises, and the evidence available so far. Link to the original report, the relevant Whitehall page and, when available, the published forecast comparison. Keep the full article list in News.

### What earns an alert

| Presidential event | What the reader needs to know | What would update the alert |
|---|---|---|
| Primary candidate enters, suspends or withdraws | Which field changed and which recent polls still included that candidate? | A sourced change to the field, followed by the first comparable survey with the updated candidate list. Never redistribute support automatically. |
| Primary calendar or delegate rule changes | Which contest, deadline or delegate calculation is affected? | The official rule and updated calendar or delegate arithmetic. |
| General election debate | Has anyone measured opinion since the debate? | Compare survey fieldwork dates with the event. Separate polls conducted before, across and entirely after it. |
| General election economic release | Does this release change an input Whitehall uses? | Match the exact data release to a published run, then link the model's breakdown of what moved. |

**The distinctive part is the follow-up.** Update one event as evidence arrives. In a fictional example, a debate ends on September 12. A poll published September 13 interviewed people September 9–11, so it belongs under “Before the debate.” A September 11–14 survey straddles it. The first September 13–15 survey qualifies as “After the debate.” Even then, a difference between polls cannot establish what caused it.

### How news and forecasting stay connected

- **Show two separate answers.** “What evidence has arrived?” might say “First post-debate survey available.” “What did the model use?” might still say “This forecast does not use presidential polls.” On Primaries, show the field or delegate update without implying a nomination forecast exists.
- **Require a record for every model claim.** A later forecast alone proves only timing. Say “Included in this run” when the saved inputs identify the matching data. Show a numerical contribution only at the level the model can isolate. If the model groups several inputs under the national environment, report the group and leave the individual event's effect unknown.
- **Keep a high bar.** Start with editor-confirmed events and direct sources. Apply the same criteria to every candidate. Keep speculation, opinion, duplicate coverage and “may be related” matches out of the strip. Corrections update the original item and preserve its history.

### First release and test

Start with candidate field changes and debate follow-ups. Reuse the [2028 News feed](specs/021-2028-news/spec.md) for discovery and the existing field and polling records for evidence. Its daily collection supports a dated briefing. Show the last check time, hide the strip when disconnected and mark delayed coverage. Leave it out on quiet days.

Add the link to [F-90, why the forecast moved](Phase_2C.md), once two comparable published runs and their input records are available. The [current model limitations](models/README.md) govern what the strip can claim. Headlines never change a probability directly.

**First test.** Give a reader the September 13 headline and the pre-debate poll. They should be able to explain why it tells us nothing about reactions to the debate, find the first qualifying survey when it arrives, and check whether any forecast used it.
