# Feature Specification: The result (Whitehall's home), post-election mode and the election-night screen

**Feature Branch**: `p2/home` | **Created**: 2026-12-20 | **Status**: In progress | **Features**: Working Whitehall (PLAN.md §0.4), #191, F-13 (read side)

**Input**: `Phase_dev.md` §4.4, the prototypes `Home.dc.html` and `PhoneHome.dc.html` (screen 1 in the prototype README). Their numbers are invented; their layout is the target.

## Why

The election was on Nov 3, 2026. Whitehall still opens on the War Room's pre-election command screen: market odds, a watchlist and a countdown-era vocabulary. The first thing anyone needs now is the result: who won each chamber, which races are not settled, and how far certification has got.

## User stories

### 1. See who won (P1)
As anyone opening Whitehall, I see the House and the Senate: seats called for each party, seats with no call yet, seats not up, and the majority line.

1. **Given** a race is called, **then** it counts for the called candidate's party. **Given** it is only ahead, **then** it is shown as ahead and never added to a party's seats.
2. **Given** Angus King or Bernie Sanders, **then** they count as Democrats and the screen says so. **Given** a 50–50 Senate, **then** the screen says the vice president breaks the tie. The words are the replay's.
3. **Given** a race went to a runoff, **then** nobody has won the seat until the runoff's result is recorded.

### 2. See what is not settled (P1)
As a journalist, I see every one of the 470 races in one of: certified, unchanged since a date, still counting, recount or contested, runoff, unopposed, not reported. The counts add up to 470. A table lists the races still counting, uncalled, in a recount or in a runoff, each linked to its race page. With none left, one line says so.

### 3. See certification by state (P1)
As an analyst, I see how many states have certified every federal race, which are waiting and which still count, with the next legal deadlines we hold. With nothing recorded, I see "No certifications recorded yet", never "0 of 50 certified".

### 4. Find the other tools (P2)
One plain line each leads to Replay, Compare, Places and Scorecard.

### 5. Read the night as it ended (P2)
At `/night` (and `/night/wall`, its full-screen layout) I see the results as they stand now and a clear link to the replay of Nov 3. The old home's live panels (seats by market leader, watchlist, movers, the economy strip, the feed) are here. Panels that need live markets say Kalshi's markets have closed.

## Requirements

- **FR-001** Certified is `LiveRace.certified`, never `finalStatus.status` (a certified unopposed race says UNOPPOSED there). The other groups come from `finalStatus`.
- **FR-002** Seat counts use the replay's `seatsOf` and its seat-bar parts; nothing is copied.
- **FR-003** A state is certified only when every one of its federal races is. Deadlines are `finalStatus.certificationDeadline`, each with its source link.
- **FR-004** The map opens on Results and adds one layer, Certification, by state.
- **FR-005** Every figure shows its source and "as of". Each pane says what failed and offers a retry when the API is down.
- **FR-006** Post-election mode: after Nov 3, 2026 nothing counts down, says "coming soon", or speaks of the election as ahead. Early vote stays out of the tabs and the find box; its address still opens.
- **FR-007** No CSV button, no `/data` link, no "day N after Election Day", no countdown.
- **FR-008** WCAG 2.2 AA, light and dark, no sideways scroll at 390px.

## Edge cases

A race missing from the feed; a result with no `finalStatus` (before the night ended); an unopposed race with no votes printed; a certified first round whose runoff is still to come; a runoff result recorded; a ranked-choice count; a tie for first; a candidate who is neither D nor R winning a Senate seat (Nebraska); the API down or slow; markets settled.

## Out of scope

CSV and the data page (F-03, F-15), entering certifications (the admin screen, F-13), seat-by-seat House gains, the 2027 specials (F-14).

## Decisions

1. **Gains are left out.** Several states redrew their House maps for 2026, so a seat-by-seat comparison with 2024 is not fair, and a chamber total against 2024 has no stored source on this screen. The Senate's 35 seats could be compared with their holders, but showing gains for one chamber only would read as a claim about both. Revisit with F-11's redistricting rules.
2. **Ranked-choice counts sit under "Still counting"**, as in the prototype ("ballots, a recount or a ranked-choice tabulation are outstanding").
3. **A result with no `finalStatus` counts as still counting**: the source has not said counting stopped. A race the feed doesn't list is "Not reported".
4. **A certified first round whose runoff is still to come** counts as certified in the count status (the state certified it) and stays in the table of open races (nobody has won the seat).
5. **A recorded runoff result decides the seat** for the runoff's winner, though the source made no call.

## Post-election wording changed

Every string in `CODE/src/features/war-room/`, `CODE/src/features/whitehall/`, the page metadata and the app manifest was checked for countdowns, "coming soon" and the election spoken of as ahead. None of the first two were left. Changed:

| Where | Before | Now |
|---|---|---|
| `/` | The War Room command screen: market odds, watchlist, "Selected race" | The result (this spec) |
| `/night` | Opened on the live feed's status, as on the night | Opens with "The night is over": results as they stand now, with their time, and links to the replay of Nov 3 and the home |
| `/night` figures | "Markets open –" | "Kalshi markets: Closed" |
| Control panels (night, wall) | "Kalshi has no open Senate control market"; "Seat count appears when race prices load" | "Kalshi's 2026 markets have closed"; "No seat count by market leader: the race markets have closed. The result is on the home screen." |
| Watchlist | "…" while waiting for prices; "Star a race on its target card"; "Show on the map" | "Closed"; "Add a race below"; "Open the race page" |
| Wall | Tile "Chamber control odds"; no word that the night ended | "Control markets"; "The night is over: these are the results as they stand now. Replay Nov 3" |
| Race page and Signals, no prices | "Waiting for Kalshi prices…", "Waiting for Kalshi" | "Kalshi's 2026 markets have closed" |
| Night and Signals sources | "Kalshi live" | "Kalshi" |
| `index.html` | VoteInformed: "Know Your Candidates. Vote Informed.", candidates and voter registration | Whitehall: the 2026 midterm results, certification and the replay |

Early vote is in neither the tab strip nor the find box; `/early-vote` still opens. Left for their owners (see the report): the results panels' "The results source is delayed; the numbers below may be behind" (the source is stale because counting stopped), "Market vs count: Nothing yet…", the social image and the canonical address, which still say VoteInformed.
