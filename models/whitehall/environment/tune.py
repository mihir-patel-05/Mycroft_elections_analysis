"""Chooses the national environment's settings, and shows how it does against simple rivals.

Each election from 1976 to 2012 is predicted from the elections before it, at six distances. 2016, 2020 and 2024 are
held out: this file refuses to score them (specs/022-forecast-models/spec.md).

    uv run python -m whitehall.environment.tune
"""

import math
from datetime import timedelta
from itertools import product

import numpy as np

from whitehall.environment.history import History, load_history
from whitehall.environment.model import DEFAULT, Settings, estimate, fit, inputs_for_backtest

TUNING_YEARS = tuple(range(1976, 2013, 4))
DAYS_LEFT = (7, 90, 180, 365, 540, 680)

INPUT_SETS = (
    ("approval",),
    ("growth",),
    ("approval", "growth"),
    ("approval", "first_term"),
    ("growth", "first_term"),
    ("approval", "growth", "first_term"),
)

GENERIC_BALLOT_FINALS = {1976: 14.0, 1980: 15.0, 1996: -1.0, 2000: 1.0, 2004: 1.0, 2008: 12.0, 2012: 1.0}
"""Gallup's last reading before the vote, D minus R: likely voters, except registered voters in 1980.

news.gallup.com/poll/111709 (1976, 1980, 2008), /poll/13879 (1996 to 2004) and /poll/158534 (2012), read 2026-12-26.
Gallup didn't publish the other years, and has only a "double-digit" lead for 1992.
"""


def rms(values: list[float]) -> float:
    return float(np.sqrt(np.mean(np.square(values))))


def score(history: History, settings: Settings, years: tuple[int, ...] = TUNING_YEARS) -> dict[str, list[float]]:
    """By distance: the typical miss, the log score (lower is better) and the share of results inside the 80% range."""
    if any(year > max(TUNING_YEARS) for year in years):
        raise ValueError("held-out elections are scored once, in whitehall/backtest")
    actual = {e.year: e for e in history.elections}
    out: dict[str, list[float]] = {"miss": [], "log": [], "inside_80": []}
    for days_left in DAYS_LEFT:
        misses, logs, inside = [], [], []
        for year in years:
            day = actual[year].day
            inputs = inputs_for_backtest(year, days_left, history=history, settings=settings)
            env = estimate(inputs, day - timedelta(days_left), day, settings=settings)
            miss = env.margin - actual[year].margin
            misses.append(miss)
            logs.append(_log_score(miss, env.sd))
            inside.append(abs(miss) < 1.2816 * env.sd)
        out["miss"].append(rms(misses))
        out["log"].append(float(np.mean(logs)))
        out["inside_80"].append(float(np.mean(inside)))
    return out


def rivals(history: History) -> dict[str, float]:
    """Neither changes with the days left. The even race's log score uses the spread of all earlier margins."""
    actual = {e.year: e.margin for e in history.elections}
    even_logs = [_log_score(actual[y], rms([m for year, m in actual.items() if year < y])) for y in TUNING_YEARS]
    return {
        "even race": rms([actual[y] for y in TUNING_YEARS]),
        "same as last time": rms([actual[y] - actual[y - 4] for y in TUNING_YEARS]),
        "even race, log score": float(np.mean(even_logs)),
    }


def generic_ballot_misses(history: History) -> tuple[float, float]:
    """The last generic ballot as a guess at the presidential margin, and an even race over the same elections."""
    actual = {e.year: e.margin for e in history.elections}
    return (
        rms([lead - actual[y] for y, lead in GENERIC_BALLOT_FINALS.items()]),
        rms([actual[y] for y in GENERIC_BALLOT_FINALS]),
    )


def _log_score(miss: float, sd: float) -> float:
    return 0.5 * (miss / sd) ** 2 + math.log(sd)


def _candidates() -> list[Settings]:
    out = []
    for inputs in INPUT_SETS:
        measures = ("growth_2q", "growth_4q") if "growth" in inputs else (DEFAULT.growth_measure,)
        shares = (1.0, 0.5) if "approval" in inputs else (DEFAULT.open_seat,)
        out += [Settings(inputs, m, s, DEFAULT.history_elections) for m, s in product(measures, shares)]
    best = (DEFAULT.inputs, DEFAULT.growth_measure, DEFAULT.open_seat)
    out += [Settings(*best, n) for n in (6, 10, None)]
    return out


def main() -> None:
    history = load_history()
    print(f"{TUNING_YEARS[0]} to {TUNING_YEARS[-1]}, points of national margin (root mean square), by days left")
    print(f"{'':58}" + "".join(f"{d:>7}" for d in DAYS_LEFT) + f"{'mean':>7}{'log':>7}{'in 80%':>8}")
    for s in _candidates():
        result = score(history, s)
        growth = s.growth_measure if "growth" in s.inputs else "-"
        name = f"{'+'.join(s.inputs)} {growth} open={s.open_seat} last={s.history_elections or 'all'}"
        numbers = "".join(f"{m:7.2f}" for m in result["miss"])
        summary = f"{np.mean(result['miss']):7.2f}{np.mean(result['log']):7.3f}{np.mean(result['inside_80']):8.0%}"
        print(f"{name:58}{numbers}{summary}{'  <- used' if s == DEFAULT else ''}")
    for name, value in rivals(history).items():
        print(f"{name:58}{value:7.2f}")
    ballot, even = generic_ballot_misses(history)
    print(
        f"last generic ballot {ballot:.1f}, an even race in the same {len(GENERIC_BALLOT_FINALS)} elections {even:.1f}"
    )
    fades = fit(history, max(TUNING_YEARS) + 1).decays
    print("days for a reading to lose 63% of its signal:", {name: round(d.days) for name, d in fades.items()})


if __name__ == "__main__":
    main()
