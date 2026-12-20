# Feature Specification: Swing explorer and place profiles (F-11)

**Feature Branch**: `p2/compare` · **Created**: 2026-12-20 · **Status**: In build · **Issue**: #140

## What and why

People want to see where places moved between two elections, by how much, and what kind of places moved. Today that means joining spreadsheets by hand. This feature is two screens:

- **Compare** (`/compare`): pick two elections and see the change for every state, House district or county, as a map, a table and a chart.
- **Place profile** (`/places/:id`): one state, district or county, with its result in every election we hold.

**This replaces the older F-11 description.** That one fixed the first election at 2024. The owner decided on Dec 20, 2026 that Whitehall compares **any two elections** we hold, so 2024 is only one of the choices.

## User stories

1. **Compare two elections (P1).** As an analyst, I pick two elections and a kind of place and see how far each place moved. *Test:* open 2020 President to 2024 President by county; the summary, map and table agree.
2. **Find the places I care about (P1).** I narrow the list by state, name, direction, population, density, income or education, and sort by any column. *Test:* filter to Pennsylvania; the table says "67 of 3,112".
3. **Read one place (P1).** I open a county, district or state and see every result there, and compare any two. *Test:* open `/places/42017`.
4. **Share what I see (P1).** The link holds the elections, place, filters and sort. *Test:* reload; nothing changes.
5. **See a pattern (P2).** I plot the swing against population, density, income or education.

## Requirements

**Choosing**
- **FR-1** Two pickers list every election the API holds. Swing is always the later election minus the earlier one. A pair picked in the wrong order is explained and one click puts it right. Elections from the same year can be swapped freely.
- **FR-2** State, district and county are always offered. One that the pair can't show is disabled, with the reason in words.
- **FR-3** One-click comparisons: President 2020 to 2024 by county, House 2024 to 2026 by district, and 2024 President to 2026 House by county. With nothing chosen, the first one opens.
- **FR-4** The elections, kind of place, state, selected place, sort, filters and chart measure live in the address.

**Reading**
- **FR-5** A summary says in words how many places were compared, how many moved toward each party, how many didn't move, the median swing, and how many places were left out for each reason.
- **FR-6** Different offices get a "Different offices" chip and one sentence on why it matters. Uncertified results get a "Provisional" chip and a count.
- **FR-7** The map's first layer is Swing: the same steps on both sides (1, 3 and 6 points), one colour for "under 1 point", and patterns, never that colour, for places that can't be compared.
- **FR-8** The table shows both margins, the swing, votes, the change in votes, population, density, income, education and the status. Every column sorts, missing values stay last in both directions, and "Showing 67 of 3,112" is always visible. Sorting 3,200 rows takes under 100 ms.
- **FR-9** Selecting a place on the map, in the table or in the chart selects it everywhere, and opens its results with a link to its profile.
- **FR-10** "How this is calculated" shows the API's own formula and the rules.

**Place profile**
- **FR-11** A chart and a table show every result. Unopposed races and missing results are said in words. Results on earlier district lines are listed apart and never compared with current ones.
- **FR-12** The profile compares two elections for that place, shows its population, income and education, frames it on the map, and links to its 2026 races.
- **FR-13** `/places` finds a state, district or county by name or code and lists the states. An address that names no place says so.

**Everywhere**
- **FR-14** Every figure has its source and time. Missing is a dash with a reason, never 0.
- **FR-15** Wording, colours and order would read the same with the parties swapped.
- **FR-16** Works by keyboard and screen reader, in light and dark, and at 390px with no sideways page scroll.

## Edge cases

Unopposed races; a state with no Senate race that year; redrawn districts; Connecticut's counties becoming planning regions; Alaska, which doesn't report by county; a swing of exactly zero; a filter on a figure some places lack (they are left out and counted); a pair where nothing can be compared; an election or place in the address that doesn't exist.

## Decisions

- **The order of the two elections is fixed.** Swing is later minus earlier, so one pair never shows two opposite answers.
- **The table opens on the largest change first, in either direction.** Sorting by direction would put one party's gains on top.
- **"Change in votes", not "turnout".** We hold votes cast, not eligible voters for each year, so a turnout rate would be a guess.
- **Filters on kinds of place change the summary, map, table and chart. The table's own search and direction filter change only the table.** Otherwise "toward Democrats" would make the summary say nobody moved the other way.
- **No CSV download yet.** `Phase_dev.md` section 7.3 moves downloads to Phase 3.

## Out of scope

Precinct results, predictions, reasons for a swing, CSV export, population by year, which counties make up a district, and the demographics, economy and news panes (they come with the map piece).
