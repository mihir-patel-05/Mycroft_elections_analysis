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
6. **(P2)** As a viewer, I add someone who is missing from a party's list and take off people I don't think will run, before
   I fill in that party's states.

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
- **R6** The map is in the address, after the `#` so it is never sent to a server, and nowhere else. Older links with it
  in the query string still open. Junk is dropped. A candidate key nobody has is kept and shown as unknown. A map that came in
  a link, and is not saved in this browser, says so.
- **R7** Up to 20 dated maps can be saved in the browser, opened and deleted. Blocked or full storage says so and breaks
  nothing. Nothing is sent to the server.
- **R8** Where the forecast will go, one "Forecasting features will be released soon" per mode. No likelihood or
  predicted margin from us.
- **R9** Every colour also has a letter and is said in words.
- **R10** **Each party's list can be changed** (added Dec 22). In a nomination mode a viewer adds a name or takes someone
  off, for that party only. It changes this map, never the site's own list.
  - Added people come after our list and say "added to this map". They can win states and be made the nominee. A name uses
    the same key as our list would, so someone who later joins our list is shown once.
  - Someone already on the list is refused, with the same rules for one person's spellings as our own list (016 R8).
    Naming someone who was taken off puts them back.
  - Taking someone off clears their states and their nomination, says so, and can be undone. People taken off can be put
    back. Nobody else's colour changes.
  - The changes are in the address (`dadd`, `radd`, `dcut`, `rcut`), so links, saved maps and Undo carry them. Clear keeps
    them. At most 20 names are added per party, of 80 characters each, made only of what names are made of. Someone who
    still holds a pick in a link is never treated as taken off.

## Edge cases

- **Nobody added yet:** the nomination maps say so. President still works, with two nominees not decided.
- **The candidate list fails to load:** picks stay, shown by key, and nobody is called unknown.
- **Tennessee's 2028 special election:** Senator Blackburn leaves in January 2027 and her appointee isn't named, so the
  list says that.
- **Minnesota's November 2027 special election** can change the count of seats not up; the screen says so.

## Out of scope

Comparing with a forecast, scoring saved maps (F-92), delegate estimates, results of states that have voted, House
districts, territories, and candidates of other parties.
