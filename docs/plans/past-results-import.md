# Loading past results (#137)

`npm run import:past-results` puts past election results into the `historical_results` table, where `/api/v1/elections`, `/compare` and `/places` read them. Run it by hand: once for a new database, and again when a file changes. The API never runs it.

## The commands

From `backend/`, with `DATABASE_URL` set to the database you want to fill:

```bash
npm run prisma:deploy                        # once, so the table exists
npm run import:past-results -- --all         # all 63 files in the repo
npm run import:past-results -- --file ../CODE/public/data/past-results/president-2024.json --office president --year 2024
```

**Into production.** The API's image doesn't have the files, so use one of these:

- **From a laptop:** run `--all` with `DATABASE_URL` set to the database's public address. The files come from the repo.
- **From a one-off command in the `api` service on Railway:** the files come from the website, which already serves them.
  ```bash
  node dist/scripts/import-past-results.js --all --dir https://<the web address>/data/past-results
  ```

The first load writes 104,327 rows and takes about 9 seconds against a local database. Loading everything again takes about a second.

## What it does

- **The same file twice changes nothing.** Not even a timestamp.
- **A changed file** is applied in one transaction: new rows are added, changed rows corrected, and rows no longer in the file removed.
- **The wrong file is refused** before anything is written: another office or year, not JSON, a missing column, or fewer places than a complete file has (51 states and 3,100 counties for president, 435 House districts, 30 Senate states). Only a presidential election before 2000 may come without counties.
- **The totals are checked.** Before it commits, the database's votes and rows must equal the file's.
- **Every row** links to its source (one for each office, and a second for president before 2000), its import run, and the file's path and SHA-256.

The API keeps answers about past elections for up to an hour, so a reload shows after that or when the API restarts.

It prints one line per file, then the rows read, inserted, updated, removed and unchanged for each office.

## What it reads

| File | Where it comes from |
|---|---|
| `president-YYYY.json`, `senate-YYYY.json`, `house-YYYY.json` | `CODE/public/data/past-results/`, built by `npm run build:past-results` in `CODE/` |
| MIT's own CSV (`.csv` or `.tab`) | [Harvard Dataverse](https://doi.org/10.7910/DVN/VOQCHQ). One file holds every year, and `--year` picks one. Not for president before 2000: load the JSON |

The dataset's name, link and version come from `meta.json` beside the file, or the repo's when there is none. With a CSV, the version comes from the CSV.

MIT's CSV goes through the same rules as `CODE/scripts/build-past-results.mjs`, copied into `backend/src/features/history/medsl-csv.ts`. Change both together.

## President before 2000

MIT's county file starts in 2000. The elections of 1976 to 1996 come from a second MIT dataset, [U.S. President 1976–2024](https://doi.org/10.7910/DVN/42MVDX) (Dataverse version 10.1, public domain under CC0), which has states only. So:

- **There are no counties for those years,** in the files, the database or the API. They're absent, not zero. The table and the API list those elections by state only, and a county comparison across 2000 says why it can't be made.
- **They have their own source,** `mit-election-lab-president-state`, with that dataset's name, DOI and version. In `meta.json` it is `offices.president.earlier`, and `countyYears` lists the years with counties.
- **2000 onward still comes from the county file,** though the state file covers those years too. Nothing about them changed.

To rebuild only these years: `npm run build:past-results -- --only=president-state` in `CODE/`. It leaves every other election's file alone.

Rules for this file:

- A nominee's votes on every party line are added together (New York's Liberal, Conservative and Right to Life lines).
- Names are turned round to match the later files: "CARTER, JIMMY" is "JIMMY CARTER".
- A candidate the file doesn't name is "Other candidates". In 1996 that is Ross Perot in Alabama, Mississippi, New Jersey, South Dakota, Tennessee, Washington and Wisconsin. We don't fill the name in.
- Three lines are left out because they are no one's votes: New York's blank ballots in 1992 (152,951) and 1996 (123,000), and Nevada's "none of the above" in 1996 (5,608).

## What differs from the official counts

- **President 2020** adds up to 81,264,648 for Biden and 74,218,999 for Trump. The FEC's certified totals are 81,283,501 and 74,223,975. MIT's county file is short by 18,853 and 4,976 votes.
- **Florida 2000** uses the certified canvass for the state. Its counties add up to 2,450 fewer votes, and to Gore by 202.
- **South Carolina 1992** uses the FEC's count ("Federal Elections 92", pages 10, 26 and 27), which the American Presidency Project also has. MIT's file has 525,514 for Clinton and 119,257 for Perot; the official numbers are 479,514 and 138,872.
- **President 1976 to 1996** was compared with the [American Presidency Project](https://www.presidency.ucsb.edu/statistics/elections) in every state (Dec 21, 2026). The winner is the same in all 306 state results, and both major candidates' votes are identical in 277 of them. National totals:

  | Year | Democrat, ours | Theirs | Republican, ours | Theirs |
  |---|---|---|---|---|
  | 1976 | 40,825,839 | 40,830,763 | 39,145,771 | 39,147,793 |
  | 1980 | 35,480,948 | 35,483,883 | 43,898,770 | 43,904,153 |
  | 1984 | 37,568,137 | 37,577,185 | 54,455,073 | 54,455,075 |
  | 1988 | 41,809,074 | 41,809,074 | 48,886,097 | 48,886,097 |
  | 1992 | 44,908,303 | 44,909,326 | 39,103,872 | 39,103,882 |
  | 1996 | 47,401,898 | 47,402,357 | 39,198,482 | 39,198,755 |

  Differences of 1,000 votes or more for a major candidate, all kept as MIT files them: Washington 1984 (Mondale 9,000 fewer), Vermont 1976 (Carter 3,156 fewer, Ford 1,698 fewer), South Carolina 1980 (Carter 2,165 fewer, Reagan 2,564 fewer), California 1980 (Reagan 1,864 fewer), Ohio 1976 (Carter 1,662 fewer), Florida 1992 (Clinton 1,000 fewer) and Kentucky 1980 (Carter 1,000 more).
- **New York 1976** has 143,037 votes under a blank name with no party. They are probably blank or void ballots: with them the state adds up to 134,092 more than the official total. We keep them as filed, under "Other candidates", so every candidate's share there is about 2% too low.
- **Smaller candidates before 2000** are not complete in every state. The largest gaps in a state's total are California 1976 (63,347 fewer than the American Presidency Project) and Ohio 1984 (15,616 more).
- **Alaska** has no county results for president. It reports by state house district.
- **18 candidates** are counted under their own party where MIT files them as "other", such as Tammy Duckworth in 2022. MIT's label is kept in `party_detail`.
- **Nine Louisiana races** mix two rounds of voting. They're stored as filed, and the API shows no result for them (`specs/001-past-results/spec.md`).

## Adding something new

House and Senate results by county need MIT's precinct files added up to counties first. The table and the reads already have a county level for them; the importer doesn't read that format yet.
