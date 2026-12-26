# The Python forecasting models

**Status:** written Dec 21, 2026 as a guide to what we planned. **Models 1 to 8 were built on Dec 26, 2026**, in [`models/`](../../models/README.md) (`specs/022-forecast-models/`). Nothing is published, and no page or API reads them yet. Models 9 and 10 aren't built: there are no final 2028 maps, and election night needs the stored 2026 snapshots. Section 9 says where the code differs from this guide. The features are in `Phase_2C.md`, the build order in `phase-2c-implementation.md`, and the setup in `Phase_dev.md` section 9. Numbers marked *(starting point)* are first guesses for a spec to test, not decisions.

## 1. The idea in one minute

We don't build one big model. We build a chain of small ones, each answering one question:

1. How does this place usually vote? **(lean)**
2. Which way is the country moving? **(national environment)**
3. What do the polls say? **(polling average)**
4. Put together, what is the likely margin here, and how wrong could we be? **(combining step)**
5. If we played the election thousands of times, how often does each side win? **(simulation)**
6. How does that change if a particular person is the nominee? **(nominee effects)**

Then a separate set of code **checks our record**: would this have worked in past elections?

```mermaid
flowchart LR
    A["1 Lean"] --> D["4 Combine"]
    B["2 National environment"] --> D
    C["3 Polling average"] --> D
    D --> E["5 Simulation:<br/>President, Senate, House"]
    E --> F["6 Nominee effects"]
    E --> G["7 Why it moved"]
    E --> H["8 Track record"]
```

These are mostly plain statistics, not deep learning. That is on purpose. We have a few dozen elections to learn from, not millions of examples, and every number has to be explainable on the page.

## 2. The models at a glance

| # | Model | Question it answers | Method | Feature | Size |
|---|---|---|---|---|---|
| 1 | Lean | How far does this place vote from the nation? | Weighted average of past elections | F-81 | Small |
| 2 | National environment | What would the national margin be today? | Weighted average plus a small regression | F-82 | Small |
| 3 | Polling average | What do recent polls say in each state? | Weighted average or a smoothed trend | F-80 | Your design |
| 4 | Combine | What margin do we expect, and how unsure are we? | Bayesian weighting | F-83, F-84 | Medium |
| 5 | Simulation | How often does each side win? | Monte Carlo with linked errors | F-60, F-83, F-84 | Large |
| 6 | Nominee effects | How would this matchup differ? | Heavily cautious regression | F-100 | Medium |
| 7 | Why it moved | Which input changed the forecast? | Re-running with one input swapped | F-90 | Small |
| 8 | Track record | Would we have been right before? | Backtests and scoring | F-89 | Large |
| 9 | New district lines | How would this redrawn seat have voted? | Reassigning precinct votes | #162 | Large |
| 10 | Election night | What do uncounted votes look like? | Regression on counted places | #177, F-97 | Large |

## 3. Each model

### 1. Lean

- **In:** past results. We hold presidential results from 2000 (older ones are being added), and Senate and House results from 1976.
- **How:** take each place's margin minus the national margin, and average the last few elections, counting recent ones more. For Senate and House seats, add an adjustment for an incumbent running.
- **Out:** one number per state and district, such as "votes 3 points more Republican than the country".
- **Example:** with a lean of R+3 and a country at D+4, the model expects about D+1.
- **Weak spot:** House districts. Many were redrawn, and we have no presidential results by district until model 9 exists.

### 2. National environment

- **In:** presidential approval, the generic ballot when there is one, special election results, and a few economic measures.
- **How:** turn each into a national margin, then average them with published weights. The economic part is a small regression on past presidential elections, limited to two or three inputs because there are so few elections.
- **Out:** one national margin per day, with a range and each part shown on its own.
- **Weak spot:** approval rates the current president, who may not be on the ballot.

### 3. Polling average

- **In:** VoteHub polls, plus any source you add.
- **How:** we already have a simple average in TypeScript (`polls-avg-v1`): newest poll per pollster, bigger and more recent polls count more. The Python version would add a trend over time and correct for pollsters that lean one way.
- **Out:** per state and day: the average, its spread, how many polls, and "no public polling" where there are none.
- **Weak spot:** VoteHub had no 2028 general-election polls on Dec 21, so this contributes nothing at first.
- **This one waits for your design.**

### 4. Combine

- **In:** models 1, 2 and 3.
- **How:** lean plus national environment gives a starting estimate. Polls then pull it toward what they say: the more polls, and the closer the election, the harder they pull. This is Bayesian updating.
- **Out:** an expected margin and an uncertainty for each state and seat.
- **Example:** in mid-2027, with no polls, a state is all lean and environment with a wide range. In October 2028, with 15 polls, it is mostly polls with a narrower one.

### 5. Simulation

This is the heart of the forecast.

- **In:** every expected margin and its uncertainty.
- **How:** play the election about 10,000 times *(starting point)*. Each time, draw a random error with four parts:
  - **national:** every state misses the same way
  - **regional:** neighbours miss together
  - **demographic:** places with similar voters miss together
  - **local:** this one state is just off
- **Out:** the share of simulations each side wins, the range of electoral votes, the tipping-point state, and the chance of controlling the Senate and House.
- **Why linked errors matter:** if we're wrong in Wisconsin, we're probably wrong in Michigan the same way. Treating states as separate coin flips makes the favourite look far too safe.
- **One run covers all three offices,** so "if this ticket wins, who gets the Senate?" has a consistent answer.

### 6. Nominee effects

- **In:** polls that test several nominees at once, favourability, and home state.
- **How:** compare how each person does within the same poll, then pull that number strongly toward zero until a lot of polls agree. The formula is the same for everyone.
- **Out:** a shift per candidate with an uncertainty, plus an evidence level: none, thin or good.
- **Weak spot:** most people will be at "none" through 2027. If this doesn't beat "no effect" in backtests, we publish zero and say so.

### 7. Why it moved

- **How:** run today's forecast with yesterday's value for one input at a time, and see how much the answer changes.
- **Out:** "new polls +1.2, national environment −0.4".

### 8. Track record

- **How:** pretend it is a past election, use only what was known then, and compare with what happened. The election being tested is always left out of the data the model learned from.
- **What we measure:**
  - **Calibration:** do things we call 70% happen about 70% of the time?
  - **Brier score:** how far our chances were from the results. Lower is better.
  - **Against simple rivals:** "same as last time" and the plain poll average. If we can't beat them, the extra work isn't earning its place.
- **Weak spot:** testing how we use polls needs old polls, which VoteHub doesn't have.

### 9. New district lines

- **How:** take precinct results from past elections and add them up inside the new district shapes.
- **Out:** how each 2028 House seat would have voted in 2024. The House forecast depends on it.

### 10. Election night

- **How:** compare counted places with what we expected there, and apply that shift to similar places still counting. Tested first on our recording of the 2026 night.
- **Out:** a range that narrows through the night. It is an estimate, never a race call.

## 4. What isn't a Python model

- **Picking nominees, calling states, scenarios and paths to 270** run in the browser, using the simulations Python saved. That is why they can answer instantly.
- **Market prices** are shown beside our forecast. They aren't an input, except in a separate version labelled that way.
- **AI never sets a forecast number.** It may explain a change, with sources.
- **Deep learning models from Hugging Face** would read text such as speeches, not predict results. What's available and what fits is in `hugging-face-models.md`.

## 5. Tools

| Tool | Used for |
|---|---|
| NumPy, SciPy | The simulation and the probability maths |
| statsmodels | Regressions in models 2, 6 and 10 |
| scikit-learn | Finding similar places |
| Polars, DuckDB | Loading and reshaping data |
| GeoPandas, tobler | District lines (model 9) |
| PyMC or NumPyro | Only if models 3 and 4 outgrow the simpler tools |
| pytest, ruff, uv | Tests, code checks, installing packages |

None of these needs a graphics card. They run once a day as a scheduled job on Railway, and the website reads the saved results.

## 6. How the code would be laid out

```text
models/
  common/        run bookkeeping, loading data, saving results
  lean/          model 1
  environment/   model 2
  polls/         model 3
  forecast/      models 4, 5, 6 and 7
  backtest/      model 8
  districts/     model 9
  night/         model 10
  tests/
```

Every run saves its inputs, version and random seed, so any past forecast can be rebuilt exactly.

## 7. The order to build them

1. **The setup and model 5's engine**, first used for 2026 seats (F-60).
2. **Models 1 and 2:** enough for a forecast with no polls.
3. **Model 8's first half:** test those two on past elections before anything goes public.
4. **Models 3, 4 and 5 for the president:** the first public forecast.
5. **Models 6 and 7.**
6. **The Senate**, then **model 9** and **the House.**
7. **Model 10**, in time for a rehearsal before November 2028.

## 8. Questions for you

*These are still open. The code uses the simplest answer to each until you decide: the site's own average for question 1, no old polls for question 2, and simple methods for question 3.*

1. **Polling (model 3):** what is your design, and does it record which nominees each poll tested?
2. **Old polls (models 6 and 8):** can we use an archive such as FiveThirtyEight's, if its terms allow it?
3. **Complexity:** are you happy to start with simple methods and add more only when a backtest shows they help? I recommend it.

## 9. What was built differently (Dec 26, 2026)

| Model | This guide | The code |
|---|---|---|
| 1 Lean | Average the last few elections | The last two elections, the older one counting a tenth as much, with the nominees' home-state advantage taken out. On 1976 to 2012 it was barely better than using the last election alone |
| 2 Environment | Approval, generic ballot, special elections, economy | Approval, growth and whether the president's party is in its first term, weighed against the spread of past elections. The generic ballot is shown but carries no weight, and special elections wait for F-14 |
| 3 Polls | Waits for your design | The site's own average (`polls-avg-v1`) with an error size added, and a trend line that isn't used in the forecast. Your design can replace it |
| 5 Senate and House | Each state's result plus incumbency | Learned from past races: the state's lean, the last margin for the seat, and an elected incumbent running. The House is experimental |
| 6 Nominees | A cautious regression | The same, but every effect is 0 today: our polls database can't store presidential matchups yet |

**How they did.** Scored on elections no setting was chosen on ([`models/BACKTESTS.md`](../../models/BACKTESTS.md)), the presidential model was no better than moving the last map by one national swing. The Senate and House models beat every simple rule on single seats, but not on who controls the chamber. The ranges were wider than they needed to be. None of this could test polls.

Each run saves its inputs, and `whitehall-forecast rerun` rebuilds it exactly. DuckDB, scikit-learn, GeoPandas and PyMC weren't needed.
