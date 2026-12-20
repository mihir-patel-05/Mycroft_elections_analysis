# Feature specification: past results in the database, and the reads built on them

**Branch:** `p2/data` | **Created:** Dec 20, 2026 | **Status:** Built | **Issues:** #137, and `/elections`, `/compare`, `/places` from #138

## What and why

Whitehall can't compare two elections today. The past results sit in JSON files that the browser downloads, and the 2026 results sit in the database. This feature loads the past results into one table, `historical_results`, and adds three reads that put past and 2026 results side by side. The Compare screen, the place pages and the map's Past results layer all read them.

## User stories

1. **Load a file (P1).** As the owner, I give one command a file, an office and a year, and the results are in the database. Running it again changes nothing.
2. **Compare two elections (P1).** As a reader, I pick two elections and see how every state, county or House district moved, or a plain reason why a place can't be compared.
3. **Look up a place (P1).** As a reader, I open a state, county or district and see every election we hold for it, newest first.
4. **See what we have (P2).** As a screen, I ask which elections exist, at which levels, from which source, and whether they're final.

## Requirements

**Loading**

- **R1.** `historical_results` has one row per candidate, office, year, place, stage and special flag. It keeps the party (D, R or O), the party as the source wrote it, the votes, and what the source says about the race: write-in, unopposed, unofficial, first round only, held in another year.
- **R2.** Votes the source doesn't give are null, never 0.
- **R3.** Every row links to its `DataSource`, `IngestionRun` and `RawArtifact`.
- **R4.** Loading an unchanged file writes nothing. A changed file is applied in one transaction: all of it or none of it.
- **R5.** A file for another office or year, or one that is malformed or incomplete, is refused before anything is written.
- **R6.** Before a load commits, the votes and rows in the database are added up and must equal the file's.
- **R7.** The command prints rows read, inserted, updated, removed and unchanged, and the vote totals per office and year.

**Reading**

- **R8.** The answers match `CODE/src/features/whitehall/api/types.ts`. Tests check them against Zod contracts.
- **R9.** A margin is the Democratic share minus the Republican share, in points of all votes cast. A swing is the later margin minus the earlier one. Swapping the two parties flips the sign and changes nothing else.
- **R10.** A swing is given only when `status` is `compared`. Every other row says why not, and every status is counted.
- **R11.** 2026 comes from the results tables through the existing read model, with the same rules for test data.
- **R12.** A bad parameter answers 400 and says what's wrong. A place we hold nothing for answers 404.
- **R13.** Answers about the past can be cached for an hour, and answers with 2026 in them for a minute.

## When a place is compared, and when it isn't

The first rule that fits decides the status.

| Status | When |
|---|---|
| `redrawn` | House by district, and the state's lines changed between the two elections, or we can't vouch that they didn't |
| `boundaries-changed` | The county, or its code, isn't the same place in both years: Broomfield, CO and its four parent counties (2001), Bedford city, VA (2013), Connecticut's counties against its planning regions |
| `no-contest` | No race for the office there in one of the two years |
| `no-result` | We have no usable number: Alaska by county for president, a 2026 county missing from the count, a race the source got wrong |
| `unopposed` | Any race there had one candidate, or a candidate from only one of the two major parties, so the margin says who ran and not how voters moved |
| `compared` | Everything else |

**District lines.** We vouch for lines from 2002 on, using a list of every state that redrew between two elections since. The list for 2026 is a copy of `redistricting-2026.json`, and a test checks the two agree. Before 2002 we haven't checked, so districts are marked `redrawn`. A state with one at-large seat in both years has no lines, so it always compares.

| First election on new lines | States |
|---|---|
| 2026 | AL, CA, FL, LA, MO, NC, OH, TN, TX, UT |
| 2024 | AL, GA, LA, NC, NY |
| 2022 | Every state, after the 2020 census |
| 2020 | NC |
| 2018 | PA |
| 2016 | FL, NC, VA |
| 2012 | Every state, after the 2010 census |
| 2006 | GA, TX |
| 2004 | ME, PA, TX |

## Decisions

- **The race that decided the seat counts.** When Georgia's Senate race went to a runoff, we compare the runoff. The place page lists both rounds, the deciding one first: regular runoff, regular election, special runoff, special election.
- **2026 runoffs.** Once an editor records a runoff's result, it decides the race. Its counties still have only the first round, and the answer says so. Until then we show the first round and say a runoff is coming, even if that round is already certified.
- **Two Senate races in one state in one year:** we compare the regular election, not the special one, and the answer names the states this happened in. The place page lists both.
- **Louisiana runoffs the source mixed up.** For nine Louisiana races the source adds the November and runoff votes together, or the totals are wrong by a round number. We store them as filed and show no result: Senate 2002, 2014 and 2016; House LA-02 2006, LA-05 and LA-06 2014, LA-03 and LA-04 2016, LA-05 2020.
- **Party labels the source got wrong.** In a few races the source files a major-party candidate under "other" or gives no party at all (Illinois, Maryland and Alaska's Senate races in 2022, Wyoming's in 2020, Minnesota's "Independent-Republican" House candidates). Left alone, Illinois 2022 would read as a Republican win by 41 points. We set the party and keep the source's own label beside it.
- **2026 counties** are the sum of every race's votes in that county. If one of those races was unopposed, the county isn't compared, because its total is missing voters.
- **House by state** adds up the state's districts. When a party skipped any of them, the state's status is `unopposed`: the totals are still there, but not a swing. Otherwise Alabama would "swing" 39 points from 2024 to 2026 only because of who ran. That rules out 16 states for 2024 to 2026, California, Texas and Pennsylvania among them.
- **Names** are repaired when they're read (capitals, and accents the source garbled). The table keeps the source's spelling.
- **Strong independents.** The margin is always Democrat against Republican, so it says less where someone else beat one of them (Alaska's House race in 2026). The answer names those places.
- **Race codes** are given only for 2026, the only year with race pages.
- **Density is null.** Nothing we hold has land area, and the map's county shapes are up to 92% off because they include water. The Census Gazetteer file has it; adding that is a small follow-up.
- **Facts for a district** use the 119th Congress lines (elected in 2024), so they're null for an election held on other lines.

## Edge cases

- Florida 2000: the state total is the certified canvass, 2,450 votes more than its counties add up to.
- Districts cross county lines by slivers where nobody votes. A part with 0 votes is left out of its county.
- Alaska reports president by state house district, so it has a state result and no county results.
- Maine and Alaska count ranked choice. Past results and 2026 both use first-choice votes.
- A tie has a margin of 0 and goes to neither party.

## Out of scope

House and Senate results by county before 2026 (they need MIT's precinct files added up first), any screen, and the replay and scorecard reads (spec 002).

## Done when

- [x] The database totals equal the files for every office and year.
- [x] President 2020 to 2024 compares by state and county, and House 2022 to 2024 and 2024 to 2026 by district.
- [x] Every county comparison answers in under 750 ms once cached.
- [x] Backend checks pass with no skipped tests.
