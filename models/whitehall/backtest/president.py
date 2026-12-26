"""Past presidential elections, forecast from what was known before them. No polls: we hold none from past elections."""

from dataclasses import dataclass
from datetime import timedelta

import numpy as np
import polars as pl

from whitehall.backtest.scoring import RIVALS, Calls, View, brier, check_allowed, recentre, rmse
from whitehall.common.places import DISTRICTS, SPLIT_DISTRICTS, STATES, UNITS, state_of
from whitehall.common.results import national_margins
from whitehall.common.runs import BacktestScore
from whitehall.common.types import Office, PresidentialSims
from whitehall.environment.history import History, load_history
from whitehall.environment.model import estimate, inputs_for_backtest
from whitehall.forecast.combine import votes_before
from whitehall.forecast.president import simulate
from whitehall.lean.districts import load_districts, offsets_by_year
from whitehall.lean.model import presidential_leans

HORIZONS = (680, 365, 180, 90, 7)
"""Days before the election. 680 is about when the 2028 forecast starts."""
SPLIT_SINCE = {"ME": 1972, "NE": 1992}
"""The first election in which the state gave a vote to each district's winner."""


@dataclass(frozen=True)
class PastTables:
    """The committed tables beside the results. Exchange the parties in all of them for the party-swap test."""

    history: History
    districts: pl.DataFrame

    @classmethod
    def load(cls) -> "PastTables":
        return cls(load_history(), load_districts())


def forecast(
    results: pl.DataFrame, year: int, days_left: int, *, seed: int, n_sims: int, tables: PastTables | None = None
) -> PresidentialSims:
    """The simulations as they would have been `days_left` days before the election of `year`."""
    tables = tables or PastTables.load()
    known = results.filter(pl.col("year") < year)
    day = next(e.day for e in tables.history.elections if e.year == year)
    environment = estimate(
        inputs_for_backtest(year, days_left, history=tables.history), day - timedelta(days_left), day
    )
    leans = presidential_leans(known, year, districts=tables.districts)
    votes = votes_before(known, year)
    return simulate(leans, environment, [], seed=seed, n_sims=n_sims, days_left=days_left, last_votes=votes)


def electoral_votes(results: pl.DataFrame, year: int) -> np.ndarray:
    """Each unit's electoral votes in `year`: its House districts that year plus two, and three for DC."""
    house = results.filter(pl.col("office") == "HOUSE", pl.col("year") == year)
    seats = dict(house.group_by("state").agg(pl.col("place").n_unique()).iter_rows())
    if sum(seats.values()) != 435:
        raise ValueError(f"The {year} results have {sum(seats.values())} House districts, not 435")
    votes = {s: 3 if s == "DC" else seats[s] + 2 for s in STATES} | dict.fromkeys(DISTRICTS, 0)
    for state, places in SPLIT_DISTRICTS.items():
        if year >= SPLIT_SINCE[state]:
            votes |= dict.fromkeys(places, 1)
            votes[state] -= len(places)
    return np.array([votes[u] for u in UNITS])


def wins(margins: np.ndarray, votes: np.ndarray) -> np.ndarray:
    """Whether the Democrat wins, by simulation. A tie is settled by turns, as in forecast/president.py."""
    votes_d = (margins > 0) @ votes
    return (votes_d * 2 > votes.sum()) | ((votes_d * 2 == votes.sum()) & (np.arange(len(margins)) % 2 == 0))


def unit_margins(results: pl.DataFrame, year: int, districts: pl.DataFrame) -> np.ndarray:
    """What happened in all 56 units. A district without a result of its own is given its state's."""
    race = results.filter(pl.col("office") == "PRESIDENT", pl.col("year") == year)
    margins = dict(race.select("place", "margin").iter_rows())
    gaps = offsets_by_year(districts, year + 1)
    return np.array([margins[state_of(u)] + gaps.get(u, {}).get(year, 0.0) for u in UNITS])


def rival_guesses(last: np.ndarray, last_national: float, national: float) -> dict[str, tuple[np.ndarray, float]]:
    """{rival: (every unit's margin, the national margin)}. See scoring.py."""
    nation = dict(zip(RIVALS, (last_national, national, 0.0), strict=True))
    return {name: (last - last_national + n, n) for name, n in nation.items()}


def score_year(
    results: pl.DataFrame,
    year: int,
    days_left: int,
    *,
    held_out: bool = False,
    seed: int = 1,
    n_sims: int = 10_000,
    tables: PastTables | None = None,
) -> tuple[list[BacktestScore], Calls]:
    check_allowed(Office.PRESIDENT, year, held_out)
    tables = tables or PastTables.load()
    sims = forecast(results, year, days_left, seed=seed, n_sims=n_sims, tables=tables)
    view, states = View(Office.PRESIDENT, year, days_left), slice(0, len(STATES))

    nations = national_margins(results)
    actual, actual_national = unit_margins(results, year, tables.districts), nations[year]
    last, last_national = unit_margins(results, year - 4, tables.districts), nations[year - 4]
    centre, national = sims.margins.mean(axis=0), float(sims.national.mean())
    rivals = rival_guesses(last, last_national, national)

    # Maine's and Nebraska's districts count toward the electoral vote but aren't scored again beside their states.
    rows = view.score_places(sims.margins[:, states], actual[states], {r: g[states] for r, (g, _) in rivals.items()})
    # A uniform swing borrows the model's national margin, so it isn't a rival to it.
    others = {r: n - actual_national for r, (_, n) in rivals.items() if r != "uniform_swing"}
    rows += view.rows("national_error", national - actual_national, 1, others)
    relative = (actual - actual_national)[states]
    lean_miss = rmse((centre - national)[states] - relative)
    # Every rival has the last map's shape, so there is one to compare with.
    last_miss = rmse((last - last_national)[states] - relative)
    rows += view.rows("lean_rmse", lean_miss, len(STATES), {"same_as_last_time": last_miss})

    votes = electoral_votes(results, year)
    won = wins(actual[None, :], votes)[0]
    chances = {r: wins(recentre(sims.margins, g), votes).mean() for r, (g, _) in rivals.items()}
    rows += view.rows(
        "winner_brier", brier(wins(sims.margins, votes).mean(), won), 1, {r: brier(p, won) for r, p in chances.items()}
    )
    return rows, Calls.of(view, STATES, sims.margins[:, states], actual[states])
