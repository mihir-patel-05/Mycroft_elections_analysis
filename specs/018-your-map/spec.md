# Spec: Your map (F-99)

**Branch:** `Phase2c` · **Date:** Dec 21, 2026 · **Status:** built; the comparison with our forecast waits for a forecast

## What and why

A viewer fills in 2028 themselves: who wins each party's nomination state by state, who wins each state in November, and
who wins each Senate seat. It needs no forecast, so it can open before one exists. A pick is a prediction of the result,
never how someone plans to vote.

## User stories

1. **(P1)** As a viewer, I pick two nominees and call the states, and see the count against 270.
2. **(P1)** As a viewer, I share my map with one link, and it opens exactly as I left it.
3. **(P2)** As a viewer, I fill in a party's primaries and make a leader the nominee on my presidential map.
4. **(P2)** As a viewer, I call the Senate seats, and a 50–50 Senate follows the vice president my map elects.
5. **(P2)** As a viewer using a keyboard or a screen reader, I can do all of this without the map.

## Requirements

- **R1** Four modes at `/2028/map`: the Democratic nomination, the Republican nomination, President, Senate.
- **R2** A brush paints a state from the map or from a grid of buttons. Painting a state with what it already has clears
  it. An eraser, Clear (this mode only) and Undo (this visit only) are always there.
- **R3** **Nominations:** the brushes are that party's people from `GET /api/v1/field/2028`, in the API's alphabetical
  order; people who are only polled say "polled, not declared". States won are counted per person. Delegates are "not set
  yet". The person with the most states is not made the nominee until the viewer asks; people who are level are all offered.
- **R4** **President:** each nominee can be "Not decided". 50 states, DC, and Maine's and Nebraska's five districts go to
  either side or toss-up; a district follows its state until it is called. A 269 to 269 tie is said to go to the House.
  "Start from 2024's result" fills in the actual result and labels it as one while the map still matches it.
- **R5** **Senate:** the 35 seats in `seats2028.ts`, plus the 65 that aren't up. 51 seats is a majority, or 50 with the
  vice president. With no winner on the presidential map, a 50–50 Senate is undecided.
- **R6** The map is in the address and nowhere else. Junk is dropped. A candidate key nobody has is kept and shown as
  unknown.
- **R7** Up to 20 dated maps can be saved in the browser, opened and deleted. Blocked or full storage says so and breaks
  nothing. Nothing is sent to the server.
- **R8** Where the forecast will go, one "Forecasting features will be released soon" per mode. No likelihood or
  predicted margin from us.
- **R9** Every colour also has a letter and is said in words.

## Edge cases

- **Nobody added yet:** the nomination maps say so. President still works, with two nominees not decided.
- **The candidate list fails to load:** picks stay, shown by key, and nobody is called unknown.
- **Tennessee's 2028 special election:** Senator Blackburn leaves in January 2027 and her appointee isn't named, so the
  list says that.
- **Minnesota's November 2027 special election** can change the count of seats not up; the screen says so.

## Out of scope

Comparing with a forecast, scoring saved maps (F-92), delegate estimates, results of states that have voted, House
districts, territories, and candidates of other parties.
