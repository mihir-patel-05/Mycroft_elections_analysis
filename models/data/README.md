# Input tables

Small tables the models read that the database doesn't hold. Each has a source we can point at, and nothing is filled in from memory: a value we couldn't find is left empty.

| File | What | Source | Read on |
|---|---|---|---|
| `presidential_districts.csv` | Presidential votes in Maine's 2 districts (1976, 1980, 1988 to 2024) and Nebraska's 3 (1992, 2000 to 2024) | State canvasses; certificates of ascertainment (National Archives); Polidata (1992); The Green Papers (Nebraska 2004); Wikipedia's county tables (Maine 1976 and 1980). A link on each row | 2026-12-26 |
| `home_states.csv` | The home state of each major-party nominee for president and vice president, 1976 to 2024 | National Archives, Electoral College pages. A link on each row | 2026-12-26 |
| `national_elections.csv` | Presidential elections 1948 to 2024: votes, the sitting president, their party and terms, and whether they ran | [American Presidency Project](https://www.presidency.ucsb.edu/statistics/elections) | 2026-12-26 |
| `approval_history.csv` | Presidential approval polls, June 1945 to October 2026 | American Presidency Project: Gallup until early 2026, several national polls after that | 2026-12-26 |
| `gdp_vintages.csv` | Real growth over 1, 2 and 4 quarters as it was published at the time, four days a year since 1959. For 1948 to 1956 the first figures we have are from October 1960, marked `published_then=false` | ALFRED, series GNPC96 (before 1992) and GDPC1 | 2026-12-26 |
| `state_demographics.csv` | Education, race and ethnicity, age 65 and over, and urban share for the 50 states, D.C. and the 5 split districts | Census Bureau: ACS 5-year 2020 to 2024, tables B15003, B03002 and B01001; 2020 Census urban shares | 2026-12-26 |
| `senate_seats_2028.csv` | The 35 Senate seats on the 2028 ballot | `CODE/src/features/whitehall/seats2028.ts`, with a link on each row. A test checks the two agree. Tennessee's class is from [congress-legislators](https://github.com/unitedstates/congress-legislators) (public domain, CC0) | 2026-12-26 |
| `senate_history_holders.csv` | Who held each Senate seat since 1976, the party they sat with, and whether they were appointed | [congress-legislators](https://github.com/unitedstates/congress-legislators) (public domain, CC0) | 2026-12-26 |
| `senate_history_independents.csv` | Independents who won a Senate seat, and the party they sat with | Votes: the site's past results (MIT Election Lab). Party: [congress-legislators](https://github.com/unitedstates/congress-legislators) (public domain, CC0) | 2026-12-26 |
| `senate_history_specials.csv` | Which seat each special Senate election was for | The same two | 2026-12-26 |
| `house_holders.csv` | Who held each House district since 2001 | [congress-legislators](https://github.com/unitedstates/congress-legislators) (public domain, CC0) | 2026-12-26 |
| `house_independents.csv` | Independents who won a House seat since 2002 | As for the Senate | 2026-12-26 |
| `house_midterm_presidents.csv` | The president's party at each midterm since 1978 | [congress-legislators](https://github.com/unitedstates/congress-legislators) (public domain, CC0), `executive.json` | 2026-12-26 |
| `house_ranked_choice.csv` | The winners of two 2026 House races decided after the first count (ME-02 and Alaska) | NHPR and Alaska Public Media. A link on each row | 2026-12-26 |

`python -m whitehall.congress.build_tables FOLDER` rebuilds the tables that come from congress-legislators. The others were typed in from their sources.

Past results themselves aren't here. On a developer's machine they come from `CODE/public/data/past-results`, and in production from the database.

## Mistakes we found in the site's past results

These are in the site's own files, so they aren't fixed here.

- **Wyoming, Senate, 1978:** the two candidates' votes are swapped. Alan Simpson (R) won. The model leaves the race out.
- **Missing:** the Senate races of North Dakota 1980 and Connecticut 2022.
- **Maine, president:** vote totals are short in 2004 (364,153 to 308,997, against the state's 396,842 to 330,201), and by about 5,400 votes in 2020 and 6,300 in 2024.
