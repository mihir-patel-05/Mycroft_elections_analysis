# Plan: The 2028 forecasting models

Background: `docs/plans/python-models.md`, `docs/plans/phase-2c-implementation.md` sections 3 to 7, `Phase_dev.md` section 9.

## Shape

```text
models/whitehall/
  common/       places, types, results, database, runs, artifact store   (types.py and places.py are the contract)
  lean/         model 1
  environment/  model 2
  polls/        model 3
  nominees/     model 6
  forecast/     models 4, 5, 7: the joint estimate, the simulation, why it moved
  congress/     the Senate and the House, drawn on the presidential simulations
  backtest/     model 8
  cli.py        one command: run, backtest
models/data/       small committed input tables, each with a README row: source, link, date read
models/contracts/  JSON Schema generated from the backend's Zod, and a sample run both sides test
```

Plain NumPy, SciPy and Polars. Nothing needs a graphics card or a probabilistic library.

## The maths, in one place

- **Unit:** two-party margin, D minus R, in points (`common/types.py`).
- **Starting estimate** for place *s*: national environment + lean of *s*.
- **Error** has four parts, drawn once per simulation:
  - national (every place), regional (census divisions), demographic (places with similar voters), local
  - national error grows with the time left; the others come from how past leans missed
  - tails fatter than normal
- **Polls** update all places together. The four parts give a covariance matrix over the 56 places; a poll average is an observation of one place, plus an error all polls share. Conditioning on it moves a place's neighbours too.
- **Senate and House** draws take each simulation's own presidential margin in that state, then add the office's error, incumbency and the seat's own error.
- **Why it moved** swaps one input at a time between two runs and averages over the orders (Shapley), so the parts add up to the whole.

## Interfaces between the pieces

| From | Function | Gives |
|---|---|---|
| lean | `lean.model.presidential_leans(results, target_year, ...)` | `dict[str, Lean]` for all 56 units, using only elections before `target_year` |
| environment | `environment.model.estimate(inputs, as_of, election_day)` | `Environment` |
| polls | `polls.average.average(polls, office, place, as_of)`, `polls.trend.trend(...)` | `PollAverage` |
| nominees | `nominees.model.effects(polls, field, ...)` | `list[NomineeEffect]` |
| forecast | `forecast.president.simulate(leans, environment, polls, *, seed, n_sims, days_left)` | `PresidentialSims`; `forecast.summary` turns draws into `SeatForecast` and totals |
| congress | `congress.senate.simulate(sims, ...)`, `congress.house.simulate(sims, ...)` | the same number of draws, by seat |
| common | `common.database`, `common.runs`, `common.artifacts` | inputs from Postgres; a run's bookkeeping, snapshot and rows |

## Storage

- One additive Prisma migration: `model_runs`, `model_lean`, `model_environment`, `model_poll_averages`, `model_forecast`, `model_forecast_totals`, `model_nominee_effects`, `model_backtests`.
- The simulations and the inputs snapshot are files in the bucket (`common/artifacts.py`), listed on the run's row. Without bucket settings they go to a local folder.
- The Zod shapes in `backend/src/features/forecast/contracts.ts` are the source; `models/contracts/*.schema.json` is generated from them, and CI fails when it is out of date.

## Constitution check

| Rule | How it is met |
|---|---|
| Nonpartisan | One formula for both parties; the party-swap test runs on every model in CI |
| Numbers from code | No AI anywhere; each run logs version, commit, input hash and seed |
| Market prices are not forecasts | Not read by any model |
| Missing is not zero | `insufficient_data`, `none`, `stale` and `too_few` are states with null numbers |
| Source and time | `models/data/README.md` gives each table's source and the day it was read; each run records its inputs' dates |
| Python writes only `model_*` | `models/sql/roles.sql` makes the two roles; the owner runs it |
| Additive migration | New tables only |
