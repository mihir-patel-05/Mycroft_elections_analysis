"""Any past Senate or House election as it looked the day before, and what then happened, kept apart.

To score a year:

    past = backtest_inputs(results, 2020, Office.SENATE)
    model = senate.fit(results, 2020)                       # reads only earlier elections
    sims = <the presidential simulations for 2020>          # in a midterm: midterm_sims(results, 2018, seed=1)
    drawn = senate.simulate(sims, model, past.seats, seed=1)
    totals = count(drawn, past.not_up, tie_to_d=sims.winner_d)
    ... compare with past.actual_margins and past.winners
"""

from dataclasses import dataclass
from datetime import date
from math import sqrt

import numpy as np
import polars as pl

from whitehall.common.places import UNITS, state_of
from whitehall.common.types import Office, PresidentialSims
from whitehall.congress.features import SIGN, History, Seat, house_national, senate_class
from whitehall.congress.model import SHARED_DF, _pairs
from whitehall.congress.tables import Tables


@dataclass(frozen=True)
class BacktestInputs:
    office: Office
    year: int
    seats: list[Seat]
    """What was known before: who held each seat, whether they were running, how it voted last time."""
    not_up: dict[str, int]
    """Senate seats not voting, by the party that held them on election day. Zeros for the House."""
    actual_margins: np.ndarray
    """One per seat. NaN where there was no two-party margin. For scoring only."""
    winners: list[str | None]
    """D or R, an independent counted with their caucus. None where we can't tell. For scoring only."""
    left_out: list[str | None]
    """Why the fit would leave this race out (uncontested, open primary, ...). Report these apart from the score."""


def backtest_inputs(results: pl.DataFrame, year: int, office: Office, tables: Tables | None = None) -> BacktestInputs:
    tables = tables or Tables.load()
    history = History(results.filter(pl.col("year") <= year), office, tables)
    races = [r for r in history.races if r.year == year]
    seats = [history.seat(r) for r in races]
    margins = [np.nan if r.margin is None else r.margin for r in races]
    winners, left_out = [r.winner for r in races], [r.left_out for r in races]
    not_up = {"D": 0, "R": 0}
    if office == Office.SENATE:
        voting = {r.seat for r in races}
        for seat in [s for s in tables.holders if len(s) == 4 and s not in voting]:
            party = history.last_party(seat, year)
            if int(seat[-1]) != senate_class(year):
                if party:
                    not_up[party] += 1
                continue
            # The seat voted, but the results files lack it (North Dakota 1980, Connecticut 2022).
            held = history.incumbent(seat, year)
            name = f"{held[1]} {held[0]}" if held else None
            seats.append(history.describe(seat[:2], False, seat, year, party, name, "unknown", bool(held and held[3])))
            won = tables.holder_on(seat, date(year + 1, 2, 1))
            margins.append(np.nan)
            winners.append(won.caucus if won else None)
            left_out.append("not in our results")
    return BacktestInputs(office, year, seats, not_up, np.array(margins), winners, left_out)


def midterm_national(results: pl.DataFrame, year: int, tables: Tables | None = None) -> tuple[float, float]:
    """The House national margin expected in a midterm, and its error: part of the last one, less a penalty for the
    president's party."""
    president = (tables or Tables.load()).midterm_president
    house = house_national(results, before_year=year)
    past = [y for y in president if y < year and y - 2 in house and y in house]
    x = np.array([[house[y - 2], SIGN[president[y]]] for y in past], dtype=float)
    y = np.array([house[t] for t in past])
    slopes = np.linalg.lstsq(x, y, rcond=None)[0]
    n = len(past)
    sd = sqrt(((y - x @ slopes) ** 2).sum() / (n - 2) * (1 + 2 / n))
    return float(slopes @ [house[year - 2], SIGN[president[year]]]), sd


def midterm_sims(
    results: pl.DataFrame, year: int, *, seed: int, n_sims: int = 10_000, tables: Tables | None = None
) -> PresidentialSims:
    """Stands in for the presidential simulations in a midterm, when nobody runs for president.

    `national` is the House national margin; a state is that plus its lean from earlier presidential elections. The
    sitting president's party has the vice president, so it wins every tie. Electoral votes are -1: there are none.
    """
    tables = tables or Tables.load()
    mean, sd = midterm_national(results, year, tables)
    history = History(results.filter(pl.col("year") < year), Office.HOUSE, tables)
    rng = np.random.default_rng([seed, 4])
    errors = sd * sqrt((SHARED_DF - 2) / SHARED_DF) * _pairs(rng.standard_t(SHARED_DF, n_sims // 2))
    leans = {state_of(u): history.leans.before(state_of(u), year) for u in UNITS}
    if missing := [s for s, lean in leans.items() if lean is None]:
        raise ValueError(f"No earlier presidential election for {missing}")
    national = mean + errors
    margins = national[:, None] + np.array([leans[state_of(u)] for u in UNITS])
    in_office = np.full(n_sims, tables.midterm_president[year] == "D")
    return PresidentialSims(UNITS, margins, national, seed, in_office, np.full(n_sims, -1))
