# Plan: past results in the database, and the reads built on them

**Spec:** [spec.md](spec.md) | **Contracts:** [`docs/plans/phase-2-contracts.md`](../../docs/plans/phase-2-contracts.md) | **How to run the import:** [`docs/plans/past-results-import.md`](../../docs/plans/past-results-import.md)

## How

| Part | File | What it does |
|---|---|---|
| Table | `backend/prisma/migrations/20261220120000_historical_results` | `historical_results` and its four enums. Additive only |
| Parse | `backend/src/features/history/past-file.ts` | Checks a JSON file and turns it into rows |
| MIT's CSV | `backend/src/features/history/medsl-csv.ts` | Turns MIT's own file into the same JSON shape, by the rules of `CODE/scripts/build-past-results.mjs` |
| Load | `backend/src/features/history/import.ts` | Compares the rows with the table and writes the difference in one transaction |
| Command | `backend/src/scripts/import-past-results.ts` | `npm run import:past-results` |
| Math | `backend/src/features/history/compare.ts` | Margins, swing, statuses. Pure functions |
| Places | `places.ts`, `county-names.ts`, `redistricting.ts` | Names, IDs, and which places are the same in two years |
| 2026 | `results-2026.ts` | Turns the read model's answer into the same shape as a past result |
| Past | `past-results.ts`, `labels.ts`, `facts.ts` | Reads the table back as races, repairs names, and reads the Census facts |
| Read | `service.ts`, `contracts.ts`, `history-v1.routes.ts` | The three answers, their Zod contracts and their routes |

**Getting the files to production.** The API's image is built from `backend/` alone, so the files aren't in it. The command reads them from the repo on a laptop, or from the website's own address (`--dir https://.../data/past-results`) when it runs inside Railway. It's never run by the API.

**Speed.** An index starts with office, year and geography, which is what a comparison reads. Another starts with the place. The 2026 read is kept in memory for a minute, so ten different comparisons cost one read.

## Constitution check

| Principle | How it's met |
|---|---|
| I. Nonpartisan | One formula for both parties. A test swaps the labels and expects the mirror image |
| II. Numbers come from code | Every figure is a stored count or arithmetic on stored counts |
| IV. Missing is not zero | Null votes stay null, and each reason a place is left out has its own status and count |
| V. Source and time | Rows link to source, run and artifact. **One difference:** the raw files live in this repo's git history instead of the bucket, and the artifact row records the path and the SHA-256. A corrected file updates rows in place, as #137 asks; the older file stays in git |
| VIII. Mock data | Test data shows only when the API already allows it, and then `isMockData` is true |
| IX. One platform | Served from `/api/v1`, behind `WHITEHALL_API_ENABLED` |
| Engineering rules | Additive migration, tests for each formula, parser and contract, public `Cache-Control` |
