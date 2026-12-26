# Track record: the models on past elections

**The presidential model does not beat a simple rival.** On the three held-out elections (2016, 2020, 2024), moving the last map by one national swing did slightly better on the states at every distance from the election. The model's national margin missed by more than guessing a tied country, at every distance but 90 days.

**The Senate and House models beat every rival on single seats.** On control of the Senate they do not: on the held-out years, guessing a tied national vote did better.

**No forecast here used a poll.** These are scores for the lean, the national environment and the seat formula only.

- Held-out years were first scored on Dec 26, 2026, at commit `3edba141`, with seed 2028 and 10,000 simulations. No setting and no scoring code has changed since.
- **They were scored again the same day, at `96524896`, because a code review found two bugs.** They were found by reading the code, not from these scores. Maine's and Nebraska's districts were weighed equally instead of by their votes, and years with only a handful of usable races (1978 and 1980 for the Senate, 2012 and 2022 for the House) were allowed to set the size of the error all seats share. The tables show the second scoring. No held-out score in them moved by more than 0.001 (chances) or 0.01 points, and nothing changed places. The largest change was on the tuning years: the Brier score for control of the Senate, from 0.195 to 0.202.
- To see every table, by year: `uv run python -m whitehall.backtest.run` (tuning years) or `--held-out` (all). It takes under a minute.

## What was tested

| Office | Settings chosen on ("tuned on") | Held out |
|---|---|---|
| President | 1984 to 2012, 8 elections | 2016, 2020, 2024 |
| Senate | 1988 to 2014, 14 elections | 2016 to 2024, 5 elections |
| House | 2006 to 2014, 5 elections | 2016 to 2024, 5 elections |

Each election is forecast from the results, approval and GDP figures known before it. A tuning score is flattering, because the settings were picked to make it good. The held-out score is the fair one.

**The rivals.** All start from the last result in each place:

- **Same as last time:** the same margin again.
- **Uniform swing:** that margin, moved equally everywhere to match the model's own national margin.
- **Even race:** that margin, moved equally everywhere until the country is tied.

Where a seat's last race had no two-party margin, a rival guesses that the party holding it wins by 15. Rivals have no error size, so each gets the model's own simulations, re-centred on its guess. The scores in points don't depend on that; the Brier scores do.

**Reading the tables.** "Miss" is the typical error of a margin in points (root mean square). "Brier" scores the chances: 0 is perfect, and always saying 50-50 gets 0.25. Lower is better for both. **Bold** marks the best in the row.

**Fifty states in one year are not fifty tests.** They share one national miss. The presidential held-out score rests on three elections, so small gaps there prove nothing either way.

## President

51 places: the states and DC. Maine's and Nebraska's districts count toward the electoral vote but aren't scored separately. Each year uses its own electoral votes.

| | Days before | Model | Same as last time | Uniform swing | Even race |
|---|---|---|---|---|---|
| **Held out** | | | | | |
| State miss | 680 | 5.86 | 6.19 | 5.84 | **5.74** |
| State miss | 90 | 5.43 | 6.19 | **5.35** | 5.74 |
| State miss | 7 | 5.65 | 6.19 | **5.49** | 5.74 |
| State Brier | 680 | 0.054 | 0.061 | **0.053** | 0.054 |
| State Brier | 90 | 0.047 | 0.061 | **0.045** | 0.053 |
| State Brier | 7 | 0.042 | 0.061 | **0.039** | 0.053 |
| Winner Brier | 680 | **0.232** | 0.400 | **0.232** | 0.269 |
| Winner Brier | 7 | 0.070 | 0.430 | **0.068** | 0.279 |
| **Tuned on** | | | | | |
| State miss | 680 | **10.50** | 11.31 | 10.68 | 10.93 |
| State miss | 90 | **8.22** | 11.31 | 8.46 | 10.93 |
| State miss | 7 | **7.85** | 11.31 | 8.10 | 10.93 |
| State Brier | 680 | 0.127 | **0.121** | 0.127 | 0.126 |
| State Brier | 90 | **0.090** | 0.121 | 0.091 | 0.125 |
| State Brier | 7 | **0.086** | 0.121 | **0.086** | 0.125 |
| Winner Brier | 680 | 0.221 | 0.265 | **0.220** | 0.242 |
| Winner Brier | 7 | 0.135 | 0.282 | **0.133** | 0.239 |

**Where the error comes from:**

| | Days before | Model | Same as last time | Even race |
|---|---|---|---|---|
| National miss, held out | 680 | 3.69 | 3.87 | **3.04** |
| | 180 | 3.75 | 3.87 | **3.04** |
| | 90 | **2.90** | 3.87 | 3.04 |
| | 7 | 3.85 | 3.87 | **3.04** |
| National miss, tuned on | 680 | **8.48** | 8.60 | 8.75 |
| | 7 | **4.45** | 8.60 | 8.75 |
| Lean miss, held out | any | 5.22 | **5.05** | the same |
| Lean miss, tuned on | any | **6.80** | 6.96 | the same |

The lean miss is how far states landed from the nation, as if the national margin had been known. It is the larger part held out. The lean's extra work (a second past election, home states) helped on the tuning years. Held out, it made 2020 slightly better, 2016 slightly worse and 2024 clearly worse (3.74 against 2.96).

**The Democrat's chance of winning:**

| | 1984 | 1988 | 1992 | 1996 | 2000 | 2004 | 2008 | 2012 | 2016 | 2020 | 2024 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 680 days before | 42% | 69% | 42% | 56% | 47% | 27% | 68% | 57% | 39% | 34% | 33% |
| 7 days before | 4% | 73% | 89% | 88% | 59% | 25% | 91% | 67% | 40% | 91% | 21% |
| Won | R | R | D | D | R | R | D | D | R | D | R |

## Senate

"680 days" means nobody has said who is running again. "7 days" means the ballot is known. The 680-day view still knows who held each seat on election day, which flatters it a little.

| | Days before | Model | Same as last time | Uniform swing | Even race |
|---|---|---|---|---|---|
| **Held out** (156 seats) | | | | | |
| Seat miss | 680 | **10.07** | 12.42 | 11.91 | 11.65 |
| Seat miss | 7 | **10.59** | 12.42 | 12.30 | 11.65 |
| Seat Brier | 680 | **0.069** | 0.094 | 0.094 | 0.094 |
| Seat Brier | 7 | **0.070** | 0.094 | 0.094 | 0.093 |
| Control Brier | 680 | 0.226 | 0.171 | 0.159 | **0.126** |
| Control Brier | 7 | 0.135 | 0.161 | 0.125 | **0.115** |
| **Tuned on** (454 seats) | | | | | |
| Seat miss | 680 | **17.71** | 22.15 | 21.93 | 21.94 |
| Seat miss | 7 | **16.04** | 22.15 | 21.63 | 21.94 |
| Seat Brier | 680 | **0.130** | 0.156 | 0.160 | 0.159 |
| Seat Brier | 7 | **0.120** | 0.156 | 0.159 | 0.160 |
| Control Brier | 680 | **0.202** | 0.253 | 0.232 | 0.234 |
| Control Brier | 7 | **0.202** | 0.249 | 0.223 | 0.230 |

Knowing who was running made the held-out seat miss worse, not better (10.59 against 10.07). It helped on the tuning years.

## House

| | Days before | Model | Same as last time | Uniform swing | Even race |
|---|---|---|---|---|---|
| **Held out** (1,414 seats) | | | | | |
| Seat miss | 680 | **9.78** | 14.18 | 13.42 | 13.89 |
| Seat miss | 7 | **9.74** | 14.18 | 13.30 | 13.89 |
| Seat Brier | 680 | **0.039** | 0.052 | 0.048 | 0.051 |
| Seat Brier | 7 | **0.039** | 0.052 | 0.045 | 0.051 |
| **Tuned on** (1,482 seats) | | | | | |
| Seat miss | 680 | **14.03** | 17.08 | 15.63 | 15.92 |
| Seat miss | 7 | **13.25** | 17.08 | 15.31 | 15.92 |
| Seat Brier | 680 | **0.078** | 0.084 | 0.079 | 0.079 |
| Seat Brier | 7 | **0.075** | 0.084 | 0.077 | 0.079 |
| Control Brier (2008, 2010, 2014) | 680 | 0.307 | 0.345 | 0.283 | **0.261** |
| Control Brier (2008, 2010, 2014) | 7 | 0.298 | 0.342 | **0.250** | 0.263 |

- **Naming the winner, the model is no better than "same as last time".** Held out, both got 95.0% of seats right 7 days before; at 680 days it was 95.3% against 95.0%. The gain is in margins and chances.
- **Control of the House has no held-out score.** Every held-out year had districts on new lines that we can't forecast (13 in 2020, 429 in 2022), so the chamber can't be added up. In the three tuning years where it could, both the uniform swing and the even race beat the model.

## Are the ranges and chances right?

How often the result fell inside the range:

| Range | President, tuned | President, held out | Senate, tuned | Senate, held out | House, tuned | House, held out |
|---|---|---|---|---|---|---|
| 50%, 680 days | 58% | 68% | 57% | 74% | 54% | 75% |
| 80%, 680 days | 85% | 95% | 86% | 97% | 83% | 96% |
| 95%, 680 days | 99% | 99% | 96% | 100% | 94% | 99% |
| 50%, 7 days | 66% | 67% | 58% | 69% | 55% | 75% |
| 80%, 7 days | 90% | 93% | 86% | 96% | 83% | 95% |
| 95%, 7 days | 99% | 99% | 97% | 100% | 94% | 99% |

On the held-out years **the ranges were too wide for all three offices**. States and seats have moved less from one election to the next since 2016 than in the years the error sizes were learned from.

Calibration, 7 days before: of the favorites given a chance in this band, how many won? A band with fewer than 20 forecasts is withheld.

| Favorite's chance | President, tuned | President, held out | Senate, tuned | Senate, held out | House, tuned | House, held out |
|---|---|---|---|---|---|---|
| 50 to 60% | 54% of 46 | too few (10) | 59% of 49 | too few (11) | 55% of 31 | 58% of 36 |
| 60 to 70% | 72% of 47 | too few (10) | 74% of 42 | too few (5) | 40% of 30 | 67% of 49 |
| 70 to 80% | 88% of 56 | too few (9) | 78% of 80 | too few (17) | 61% of 66 | 79% of 100 |
| 80 to 90% | 93% of 72 | too few (15) | 86% of 124 | 94% of 35 | 74% of 136 | 94% of 186 |
| 90 to 95% | 94% of 54 | too few (15) | 95% of 80 | 97% of 30 | 85% of 165 | 97% of 176 |
| 95 to 100% | 100% of 133 | 100% of 94 | 97% of 79 | 100% of 58 | 97% of 1,054 | 99.8% of 867 |

- The **House was too sure of itself on the tuning years**: seats it called 80 to 90% were won 74% of the time. The waves of 2006, 2008 and 2010 did that. The held-out years had no wave as large as 2010's, so they don't show it is fixed.
- We can't say whether a held-out presidential "70%" means 70%. There are too few of them.

## The misses

- **1988, president.** A week out the model had the Democrat ahead by 3.5 points, with a 73% chance. The Republican won by 7.8.
- **2020, president.** At 680 days the model gave the winner 34%. At 7 days it gave him 91%, but expected a margin 5.4 points too large.
- **2000 and 2016, president.** The popular vote and the electoral vote split. A week out the model gave the winner 41% in 2000 and 61% in 2016.
- **2006, Senate.** The model gave Democrats a 3% chance of control. They won it.
- **2002 and 1994, Senate.** It gave Democrats 79% and 82%. They lost it.
- **2010, House.** It gave Democrats a 94% chance of keeping control. They lost it, with 54 fewer seats than expected.
- **2020 and 2022, Senate.** At 680 days it gave Democrats 22% and 33%. They won control both times.
- **Held-out favorites at 90% or more, 7 days before, that lost:** Florida's Senate seat in 2018 (by 0.1 points), and in the House TX-32, VA-02, GA-06, OK-05, UT-04 and NY-11 in 2018 and CA-48 in 2020. No state did in the three presidential elections.

## What couldn't be tested

- **Polls.** We hold none from past elections. How the forecast weighs them, and how sure it becomes near an election, is untested. The 7-day scores show approval and the economy only.
- **Nominee effects.** They come from polls, so they are untested and published as zero.
- **The House as a whole.** We have no votes on new district lines, so 2012 (7 seats scored) and 2022 (3) are close to empty.
- **Uncontested races, open primaries, ranked choice and races an independent won.** They have no fair two-party margin, so they are left out of the seat scores. They do count in the seat totals.
- **A few things were not strictly "known then".** How alike the states are is measured with today's demographics, and how states miss together was sized on 1976 to 2012. That can flatter the tuning years.
