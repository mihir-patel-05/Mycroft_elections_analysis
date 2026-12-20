# Feature Specification: Signal scorecard (F-12)

**Feature branch:** `p2/scorecard` · **Created:** 2026-12-20 · **Status:** Draft · **Issue:** #141
**Design:** `docs/prototypes/whitehall/source/Scorecard.dc.html` · **Contract:** `docs/plans/phase-2-contracts.md`

## What and why

Before the 2026 election, market prices and poll averages each pointed to a winner in many races. Nobody neutral has said how well each did, across every race, with the gaps counted. This screen at `/scorecard` does that: what each signal said at one cut-off time, set against who won. The server computes every score. The screen only shows them.

## User stories

1. **Read the scores (P1).** As an analyst, I can see each signal's Brier score, races called right and average error, with how many of the 470 races it was scored on and why the rest were not.
   *Test:* with the 2026 answer loaded, both signals show those figures, a source and an as-of time, and a poll average shows words instead of a Brier score.
2. **Compare fairly (P1).** As an analyst, I can see the signals scored on only the races they all covered, and I'm told how many races that is.
3. **Check any race (P1).** As a careful reader, I can find any of the 470 races, see what each signal said, whether it was right, by how much it missed and whether the result is certified, then open the race page or the replay.
4. **See the biggest misses (P2).** As a user, I can see the races where each signal was most confident and wrong.
5. **Change the cut-off (P2).** As an analyst, I can score the signals at an earlier moment.
6. **Judge the prices (P3).** As a user, I can see how often the favourites in each price band won.
7. **Ask about another year (P2).** As a user, I can pick 2024 or 2020 and read why there is no scorecard.

## Requirements

- **FR-1** Year, cut-off, selected race, table sort and table filters are in the address. Opening a copied link gives the same view. A value that makes no sense is ignored.
- **FR-2** The cut-off the server used is always shown, in Eastern time. The default is 6:00 PM ET on Nov 3, 2026. One, 7 and 14 days before are offered, each explained.
- **FR-3** Coverage out of 470 sits beside every score, and every unscored race is counted under a reason.
- **FR-4** A market price is labelled "market price" with its venue and price type. No signal is called a forecast of ours, and no text ranks or praises one.
- **FR-5** Right and wrong are shown in words and by shape, not only by colour.
- **FR-6** The table can list all 470 races. Races no signal covered stay in it and say "Not scored". It sorts by every number, filters by office, state, result and text, and always says how many rows are showing.
- **FR-7** A comparison on fewer than 30 races, and a price band with fewer than 20, says so.
- **FR-8** The calibration chart uses ink, not party colours, and has the same numbers in a table beside it. The line for a perfect match is named in words.
- **FR-9** Each miss links to its race page and to that race in the replay.
- **FR-10** For a year with no scorecard, the screen gives the server's reason and what would change it. There is no empty chart.
- **FR-11** "How this is calculated" gives each formula with a worked example, and the rules for unopposed races, ranked choice, runoffs, independents and ties.
- **FR-12** Loading, failed to load, not available, not scored and provisional each look different.

## Edge cases

- A signal with no value in a race: "Not scored", never 0.
- An independent wins: the Democratic to Republican margin is labelled as that, because it leaves the winner out.
- A signal whose two sides were exactly level: "Level". It favours neither party and doesn't count as right.
- A race without both a Democrat and a Republican (the Nebraska, Idaho and South Dakota Senate races): "No margin".
- A poll average dated by day, not time: shown as that day in full.
- No race covered by every signal: the comparison says so.
- A selected race that the filters hide: the screen says it is hidden and offers to clear them.
- A cut-off outside what the API takes (Oct 1 to 6:00 PM ET on Nov 3): the default is used.
- Test data: the screen says the figures are made up.

## Out of scope

- Scores at several cut-offs side by side. Scoring by time horizon was rejected on Nov 26 (PLAN.md section 0.4).
- CSV export (F-15), reporting an error (F-05), race ratings (not stored before the 2026 election), and pollster ratings.

## Decisions

- **One cut-off at a time.** The cut-off choices ask the same question at an earlier moment. The screen never draws accuracy over time, so it stays inside the Nov 26 decision. The owner may want to confirm this.
- **Cut-off times are 6:00 PM Eastern on each day.** Oct 20 and Oct 27 were daylight time, so those are 22:00 UTC, not 23:00.
- **Misses are listed per signal.** A price in cents and a poll lead in points can't be put in one order.
- **The scoring rules are the API's** (`specs/002-replay-api/spec.md`). "How this is calculated" repeats them in plain words and must change when they do.
- **A level signal** arrives as "Other, not right", because the contract has no "nobody". The screen tells it apart from an independent by the list of misses. Letting `favours` be empty in the contract would remove that step.
- **Table order starts alphabetical,** which favours no party and no signal.
- **Few races** means under 30 for a comparison and under 20 for a price band (the prototype's figure).
