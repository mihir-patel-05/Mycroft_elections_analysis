# Loading past results (#137)

`npm run import:past-results` puts past election results into the `historical_results` table, where `/api/v1/elections`, `/compare` and `/places` read them. Run it by hand: once for a new database, and again when a file changes. The API never runs it.

## The commands

From `backend/`, with `DATABASE_URL` set to the database you want to fill:

```bash
npm run prisma:deploy                        # once, so the table exists
npm run import:past-results -- --all         # all 57 files in the repo
npm run import:past-results -- --file ../CODE/public/data/past-results/president-2024.json --office president --year 2024
```

**Into production.** The API's image doesn't have the files, so use one of these:

- **From a laptop:** run `--all` with `DATABASE_URL` set to the database's public address. The files come from the repo.
- **From a one-off command in the `api` service on Railway:** the files come from the website, which already serves them.
  ```bash
  node dist/scripts/import-past-results.js --all --dir https://<the web address>/data/past-results
  ```

The first load writes 102,309 rows and takes about 8 seconds against a local database. Loading everything again takes about a second.

## What it does

- **The same file twice changes nothing.** Not even a timestamp.
- **A changed file** is applied in one transaction: new rows are added, changed rows corrected, and rows no longer in the file removed.
- **The wrong file is refused** before anything is written: another office or year, not JSON, a missing column, or fewer places than a complete file has (51 for president, 435 House districts, 30 Senate states).
- **The totals are checked.** Before it commits, the database's votes and rows must equal the file's.
- **Every row** links to its source (one for each office), its import run, and the file's path and SHA-256.

The API keeps answers about past elections for up to an hour, so a reload shows after that or when the API restarts.

It prints one line per file, then the rows read, inserted, updated, removed and unchanged for each office.

## What it reads

| File | Where it comes from |
|---|---|
| `president-YYYY.json`, `senate-YYYY.json`, `house-YYYY.json` | `CODE/public/data/past-results/`, built by `npm run build:past-results` in `CODE/` |
| MIT's own CSV (`.csv` or `.tab`) | [Harvard Dataverse](https://doi.org/10.7910/DVN/VOQCHQ). One file holds every year, and `--year` picks one |

The dataset's name, link and version come from `meta.json` beside the file, or the repo's when there is none. With a CSV, the version comes from the CSV.

MIT's CSV goes through the same rules as `CODE/scripts/build-past-results.mjs`, copied into `backend/src/features/history/medsl-csv.ts`. Change both together.

## What differs from the official counts

- **President 2020** adds up to 81,264,648 for Biden and 74,218,999 for Trump. The FEC's certified totals are 81,283,501 and 74,223,975. MIT's county file is short by 18,853 and 4,976 votes.
- **Florida 2000** uses the certified canvass for the state. Its counties add up to 2,450 fewer votes, and to Gore by 202.
- **Alaska** has no county results for president. It reports by state house district.
- **18 candidates** are counted under their own party where MIT files them as "other", such as Tammy Duckworth in 2022. MIT's label is kept in `party_detail`.
- **Nine Louisiana races** mix two rounds of voting. They're stored as filed, and the API shows no result for them (`specs/001-past-results/spec.md`).

## Adding something new

House and Senate results by county need MIT's precinct files added up to counties first. The table and the reads already have a county level for them; the importer doesn't read that format yet.
