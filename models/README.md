# Whitehall's 2028 forecasting models

Python code that forecasts the 2028 races for president, the Senate and the House. It reads the site's data, simulates the election 10,000 times, and saves the result as a versioned run. It never serves users, and nothing on the site shows a run until someone publishes it.

What each model does, in plain language: [docs/plans/python-models.md](../docs/plans/python-models.md). The spec: [specs/022-forecast-models](../specs/022-forecast-models/spec.md). How it did on past elections: [BACKTESTS.md](BACKTESTS.md).

## Run it

You need [uv](https://docs.astral.sh/uv/). It installs Python 3.13 and the packages itself.

```bash
cd models
uv sync
uv run whitehall-forecast run --from-files
```

That reads only the files in the repository, takes about 3 seconds, and writes to `models/out/`. It has no polls, and it can't forecast the House, because the 2026 House results are only in the database.

| Command | What it does |
|---|---|
| `run` | Every model for today. Saves the run, unpublished. `--from-files` reads no database |
| `rerun <document>` | Computes a saved run again from its saved inputs, and fails if any number differs |
| `why <before> <after> --metric win:PA` | Says which input moved a number between two runs |
| `backtest` | Scores the models on past elections |
| `publish <run id>` | Marks a run as the one to show. **It can't be undone or edited:** a correction is a new run. It has to be a forecast of the day it was made, with its files in the bucket |

`<document>` is the key `run` prints after "Saved as".

## Settings

| Variable | What | Without it |
|---|---|---|
| `MODELS_DATABASE_URL` | Main database, read as `models_reader` | `run` needs `--from-files` |
| `MODELS_POLLS_DATABASE_URL` | Polls database, read as `models_reader` | The same |
| `MODELS_WRITER_DATABASE_URL` | Main database, written as `models_writer` | The run is kept in files only |
| `RESULTS_PROVIDER_ENABLED_IDS` | The 2026 results sources the site shows. Copy the API's value | `run` stops. Set it to nothing for no 2026 results |
| `MODELS_ARTIFACT_BUCKET`, `_ENDPOINT`, `_REGION`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` | Where inputs, simulations and documents are saved | They go to `--out` (default `out/`), and the run can't be published |

`sql/roles.sql` creates the two database roles.

## How a run works

```mermaid
flowchart LR
    R["Past results"] --> L["1 Lean"]
    A["Approval, GDP"] --> E["2 Environment"]
    P["Polls"] --> V["3 Averages"]
    L & E & V --> C["4 Combine"] --> S["5 Simulate the president"]
    S --> SH["5 Senate and House,<br/>on the same simulations"]
    P --> N["6 Nominee effects"]
```

| Folder in `whitehall/` | Model |
|---|---|
| `lean/` | 1. How far each state votes from the nation |
| `environment/` | 2. The national margin |
| `polls/` | 3. The polling average, the same numbers the site shows, plus how wrong it may be |
| `forecast/` | 4, 5 and 7. Combining, simulating the president, and why a forecast moved |
| `congress/` | 5. The Senate and the House |
| `nominees/` | 6. How a named nominee would differ from an unnamed one |
| `backtest/` | 8. Scoring on past elections |
| `common/` | Types, places, database, saved files, run records |
| `pipeline.py`, `cli.py` | All of it in order, and the command |

Every margin is **Democrat minus Republican, in points of the two-party vote**. In simulations 2k and 2k+1 every error is opposite, so neither party can gain from the luck of the draw.

## Rules

- A missing input is missing, never 0.
- Neither party gets a constant. Swapping the parties in the inputs must swap the answer.
- Prices from prediction markets aren't an input, and no AI sets a number.
- Settings were chosen on past elections up to 2012 (president) and 2014 (Congress). Later elections are for scoring only: **never change a setting because of them.**
- Database changes go through Prisma. The shared shapes are written in TypeScript (`backend/src/features/forecast/contracts.ts`); after changing them, run `npm run models:contract` in `backend/`.

## Check it

```bash
uv run ruff check .
```

```bash
uv run ruff format --check .
```

```bash
uv run pytest
```

Tests marked `db` are skipped unless `MODELS_TEST_DATABASE_URL` and `MODELS_TEST_POLLS_DATABASE_URL` point at local test databases (`tests/local_database.py` says what they need). CI runs them all.

`python -m whitehall.lean.tune`, `whitehall.environment.tune` and `whitehall.congress.tune` show how each setting was chosen.

## What it can't do yet

- **The presidential model isn't better than a simple rule yet.** On 2016, 2020 and 2024, moving the last map by one national swing did slightly better ([BACKTESTS.md](BACKTESTS.md)). The Senate and House models did beat the simple rules on single seats.
- **No polls of the presidential race.** The polls database can't store them yet, so nominee effects are all 0 and the forecast rests on past results, approval and the economy.
- **Senate race polls aren't used.**
- **Poll settings are untested.** We hold no historical polls to test them on. Each is marked in the code.
- **The House is experimental.** It assumes 2028's districts are 2026's. A redrawn district without a result on its new lines gets no forecast, and then the chamber gets no total.
- **Independents running in 2028 aren't modelled.**
- **New district lines (model 9) and election night (model 10) aren't built.**
