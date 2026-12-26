"""Past Senate and House elections, forecast from what was known before them. No polls, as for the president.

Two views of each election:
- 7 days before: who holds each seat and who is on the ballot are known.
- 680 days before: nobody has said who is running again, as in the 2028 House today. Seats changing hands in between are
  the exception: the holder is the one on election day, which flatters this view a little.

In a presidential year both are drawn on that day's presidential simulations. In a midterm the national margin comes
from the last House vote and the president's party, which is the same on both days.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from functools import cached_property
from types import ModuleType

import numpy as np
import polars as pl

from whitehall.backtest import president
from whitehall.backtest.president import PastTables
from whitehall.backtest.scoring import RIVALS, Calls, View, brier, check_allowed, recentre
from whitehall.common.runs import BacktestScore
from whitehall.common.types import Office, PresidentialSims
from whitehall.congress import house, senate
from whitehall.congress.backtest import BacktestInputs, backtest_inputs, midterm_sims
from whitehall.congress.chamber import count
from whitehall.congress.features import SIGN, History, house_national
from whitehall.congress.model import SeatSims
from whitehall.congress.tables import Tables

HORIZONS = (680, 7)
HELD_BY = 15.0
"""A rival's guess where the last race has no two-party margin: the party holding the seat wins by this much. The same
number as in congress/tune.py."""
MODULES: dict[Office, ModuleType] = {Office.SENATE: senate, Office.HOUSE: house}


@dataclass(frozen=True)
class CongressTables:
    past: PastTables = field(default_factory=PastTables.load)
    seats: Tables = field(default_factory=Tables.load)


@dataclass(frozen=True)
class Race:
    """One office in one year: what was known, and what happened, which only the scoring reads."""

    results: pl.DataFrame
    office: Office
    year: int
    tables: CongressTables

    @cached_property
    def known(self) -> pl.DataFrame:
        return self.results.filter(pl.col("year") < self.year)

    @cached_property
    def inputs(self) -> BacktestInputs:
        return backtest_inputs(self.results, self.year, self.office, self.tables.seats)

    @cached_property
    def national(self) -> dict[int, float]:
        return house_national(self.results)

    def presidential(self, days_left: int, seed: int, n_sims: int) -> PresidentialSims:
        if self.year % 4:
            return midterm_sims(self.known, self.year, seed=seed, n_sims=n_sims, tables=self.tables.seats)
        return president.forecast(self.known, self.year, days_left, seed=seed, n_sims=n_sims, tables=self.tables.past)

    def draw(self, sims: PresidentialSims, days_left: int, seed: int) -> SeatSims:
        seats = self.inputs.seats
        if days_left > min(HORIZONS):
            seats = [replace(s, running="unknown") if s.incumbent else s for s in seats]
        module = MODULES[self.office]
        return module.simulate(sims, module.fit(self.known, self.year, self.tables.seats), seats, seed)

    def rival_guesses(self, national: float) -> dict[str, np.ndarray]:
        """The seat's last margin, moved by how far each rival thinks the House vote has moved since. See scoring.py."""
        history = History(self.known, self.office, self.tables.seats)
        nation = dict(zip(RIVALS, (None, national, 0.0), strict=True))
        guesses = {name: np.empty(len(self.inputs.seats)) for name in RIVALS}
        for j, seat in enumerate(self.inputs.seats):
            last = history.last_race(seat.seat, self.year) if seat.last_margin is not None else None
            for name, now in nation.items():
                if last is None or seat.last_margin is None:
                    guesses[name][j] = HELD_BY * SIGN[seat.holder]
                else:
                    moved = 0.0 if now is None else now - self.national[last.year]
                    guesses[name][j] = seat.last_margin + moved
        return guesses


@dataclass(frozen=True)
class Coverage:
    """What one forecast could not say. Counted, never scored as if it were a guess."""

    view: View
    seats: int
    scored: int
    not_forecast: int
    """No forecast: new district lines, or no result to start from."""
    not_comparable: int
    """Forecast, but there was no fair two-party result to compare with (uncontested, open primary, ...)."""
    chamber: str | None
    """Why there is no chance of control, or None when there is one."""


def score_year(
    results: pl.DataFrame,
    office: Office,
    year: int,
    days_left: int,
    *,
    held_out: bool = False,
    seed: int = 1,
    n_sims: int = 10_000,
    tables: CongressTables | None = None,
) -> tuple[list[BacktestScore], Calls, Coverage]:
    check_allowed(office, year, held_out)
    race = Race(results, office, year, tables or CongressTables())
    sims = race.presidential(days_left, seed, n_sims)
    drawn = race.draw(sims, days_left, seed)
    view, past = View(office, year, days_left), race.inputs
    national, actual_national = float(drawn.national.mean()), race.national[year]
    guesses = race.rival_guesses(national)

    forecast = ~np.isnan(drawn.margins).any(axis=0)
    comparable = np.array([why is None for why in past.left_out]) & ~np.isnan(past.actual_margins)
    scored = forecast & comparable
    actual = past.actual_margins[scored]
    draws = drawn.margins[:, scored]
    rows = view.score_places(draws, actual, {r: g[scored] for r, g in guesses.items()})
    before = {"same_as_last_time": race.national[year - 2] - actual_national, "even_race": -actual_national}
    rows += view.rows("national_error", national - actual_national, 1, before)
    chamber_rows, missing = _score_chamber(view, race, drawn, sims, guesses)
    rows += chamber_rows
    gaps = Coverage(
        view, len(scored), int(scored.sum()), int((~forecast).sum()), int((forecast & ~comparable).sum()), missing
    )
    places = [s.place + (" special" if s.special else "") for s, use in zip(past.seats, scored, strict=True) if use]
    return rows, Calls.of(view, places, draws, actual), gaps


def _score_chamber(
    view: View, race: Race, drawn: SeatSims, sims: PresidentialSims, guesses: Mapping[str, np.ndarray]
) -> tuple[list[BacktestScore], str | None]:
    """Seats and control, uncontested ones included, only when every seat has both a forecast and a known winner."""
    past = race.inputs
    ours = count(drawn, past.not_up, tie_to_d=sims.winner_d)
    if ours.status != "forecast":
        return [], ours.reason
    if unknown := sum(w is None for w in past.winners):
        return [], f"We can't tell who won {unknown} seats."
    seats_d = past.not_up["D"] + past.winners.count("D")
    size = sum(past.not_up.values()) + len(past.winners)
    controls = seats_d * 2 > size or (seats_d * 2 == size and _vice_president_is_d(race))
    theirs = {
        name: count(replace(drawn, margins=recentre(drawn.margins, g)), past.not_up, tie_to_d=sims.winner_d)
        for name, g in guesses.items()
    }
    chance = {name: brier(total.control_probability_d, controls) for name, total in theirs.items()}
    rows = view.rows("chamber_brier", brier(ours.control_probability_d, controls), 1, chance)
    rows += view.rows("seats_error", ours.mean_d - seats_d, 1, {n: t.mean_d - seats_d for n, t in theirs.items()})
    return rows, None


def _vice_president_is_d(race: Race) -> bool:
    if race.year % 4:
        return race.tables.seats.midterm_president[race.year] == "D"
    margins = president.unit_margins(race.results, race.year, race.tables.past.districts)
    return bool(president.wins(margins[None, :], president.electoral_votes(race.results, race.year))[0])
