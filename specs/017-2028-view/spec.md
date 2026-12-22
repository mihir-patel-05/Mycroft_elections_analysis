# Spec: The 2028 view (F-94, part of F-95)

**Branch:** `wip2028-view`, into `Phase2c` · **Date:** Dec 21, 2026 · **Status:** built, not deployed

## What and why

Whitehall gets two halves: the historical election analysis it has today, and a 2028 view. This spec builds the switch
between them, the 2028 hub, the primaries screen, and a page for each screen that waits for the forecast. Nothing here
is a forecast. Shapes and addresses are in `docs/plans/phase-2c-contracts.md`.

## User stories

1. **(P1)** As a visitor, I switch between "Historical election analysis" and "2028 forecast" in the app bar, and each
   has its own tabs. Every old link opens what it did before.
2. **(P1)** As a visitor, the 2028 hub tells me what is on the ballot, who is running, which Senate seats are up, and
   what happens next.
3. **(P1)** As a visitor, a screen that needs the forecast says it will be released soon, and points me to what works.
4. **(P2)** As a visitor, I see both parties' fields side by side, with the newest primary polls as reported.

## Requirements

- **R1** The view follows from the address: `/2028` and everything under it is the 2028 view. `/` stays the home page.
- **R2** 2028 tabs, in order: 2028 hub, Your map, Primaries, News, Forecast, Scenarios, Paths to 270, Signal board,
  Track record, Election night. News is there unless `VITE_FEATURE_2028_NEWS` is "false" (spec 021).
- **R3** The 2028 view never shows the 2026 record's time or certified count. Its status line covers the presidential
  field, primary polls, news when it is on, and the forecast.
- **R4** The find box finds both views' screens, the open view's first. A 2028 screen is marked "2028 screen".
- **R5** Forecast, Scenarios, Paths to 270, Signal board, Track record and Election night 2028 each show one line on
  what they will do and "Forecasting features will be released soon". No numbers or charts.
- **R6** The hub shows days to Nov 7, 2028, 538 electoral votes, the Senate seats and all 435 House seats; the Senate
  seats by holder, with retirements and their sources; the field by party; and a calendar.
- **R7** Every calendar date links to the page it was read on. A date we could not verify says "Not set yet". A party's
  planned primary date is marked "Party plan".
- **R8** Primaries shows each party's people by status, with date, home state and source link; the newest polls per
  party and place, with VoteHub's credit and no average; and the delegate rules, "Not set yet" unless sourced.
- **R9** Both parties get the same groups, order and wording. Nothing says who leads or will win.
- **R10** `VITE_FEATURE_2028=false` removes the switch, the tabs, the addresses and the search results.

## Edge cases

- **The field or polls can't be read:** the panel says so, with "Try again". A server without the polls route, one with
  polls switched off, and one that hasn't synced yet are each worded differently.
- **Nobody listed for a party:** "Nobody is on this list yet."
- **A link to a state with no polls:** opens on national polls.
- **The Senate seat list is empty:** the count comes from the Senate's own page, and the list says it is not ready.
- **After election day:** the countdown says "Past".

## Out of scope

Your map (spec 018), the field's admin and API (016), the polls' sync and API (020), delegate counts, money raised, and
any forecast.

## Success

Every 2028 address opens a titled screen on a phone and a desktop, in light and dark, and every address that existed
before works as it did.
