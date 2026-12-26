# Spec: The 2028 forecasting models

**Branch:** `claude/forecasting-models-2028-0429a7` · **Features:** F-80 (the model's side), F-81, F-82, F-83, F-84, F-90, F-100, the first half of F-89 · **Date:** Dec 26, 2026 · **Status:** in progress

## What and why

`docs/plans/python-models.md` describes the models and their build order. The inputs were built on Dec 21 (specs 016 to 020), and there is no model to read them. This feature builds models 1 to 8 in Python, in a new `models/` folder, with the tables they write to.

| # | Model | Built here |
|---|---|---|
| 1 | Lean | Yes |
| 2 | National environment | Yes |
| 3 | Polling average | Yes: `polls-avg-v1` in Python and a trend version. The owner's own design can replace it behind the same output |
| 4 | Combine | Yes |
| 5 | Simulation | President, Senate and House from one set of simulations |
| 6 | Nominee effects | Yes. Published as zero until a backtest supports them |
| 7 | Why it moved | Yes |
| 8 | Track record | Backtests. Live scoring comes with the 2027 elections |
| 9 | New district lines | **No.** The 2028 maps aren't final and we hold no precinct results |
| 10 | Election night | **No.** Due September 2028; it needs the 2026 snapshots in the production database |

No screen changes. Every forecast page keeps saying "Forecasting features will be released soon".

## Requirements

- **R1 One run, three offices.** The Senate and House are drawn on top of the same presidential simulations.
- **R2 Reproducible.** A run saves its inputs, version, commit and seed. The same inputs and seed give the same output.
- **R3 Party swap.** Exchanging the parties in the inputs mirrors every output. CI checks it.
- **R4 Missing is not zero.** No polls, no approval figure, an uncontested race and a seat we can't forecast each have their own state. None becomes 0 or 50%.
- **R5 Honest backtests.** Each election is predicted from data that existed before it. Settings are chosen on the tuning years only, and the held-out years are scored once.
- **R6 Against simple rivals.** Every backtest reports "same as last time" and a uniform swing beside the model. If the model loses, the report says so.
- **R7 An effect must earn its place.** Nominee effects are 0 with a wider range until a backtest supports them.
- **R8 Market prices aren't an input,** and no AI sets a number.
- **R9 Frozen.** A published run's rows are never changed. Publishing sets one timestamp on `model_runs`.
- **R10 Python writes only `model_*` tables,** and never changes the schema.
- **R11 Nothing goes public by itself.** A run is unpublished unless the job is told to publish.

## Tuning years and held-out years (fixed before any model was scored)

| Office | Tuned on | Held out |
|---|---|---|
| President | 1976 to 2012 | 2016, 2020, 2024 |
| Senate, House | 1976 to 2014 | 2016 to 2024 |

- **Settings** (weights, half-lives, which inputs, error sizes) are chosen by scoring the tuning years only.
- **Coefficients** may be refitted before each election on everything earlier than it.
- **A held-out score is reported as it comes.** Nobody goes back to change a setting because of it.

## Not included

The API's read routes, the forecast screens, a scheduled job on Railway, FiveThirtyEight's old polls (their terms are the owner's decision 3), models 9 and 10.
