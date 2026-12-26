"""The Senate half of model 5: 35 seats in 2028, drawn on the presidential simulations."""

import polars as pl

from whitehall.common.types import Office, PresidentialSims
from whitehall.congress.chamber import ChamberTotals, count
from whitehall.congress.features import History, Seat
from whitehall.congress.model import Model, SeatSims, Settings, draw
from whitehall.congress.model import fit as _fit
from whitehall.congress.names import same_person
from whitehall.congress.tables import Tables

METHOD = "senate-sim-v1"
TIE_RULE = "50-50: the simulated president's vice president breaks the tie"
NOT_UP_2028 = {"D": 40, "R": 25}
"""SENATE_NOT_UP_2028 in CODE/src/features/whitehall/seats2028.ts; a test checks it."""

SETTINGS = Settings(
    half_life=16,
    with_past=("lean", "past", "elected_incumbent"),
    without_past=("lean", "elected_incumbent"),
    shared_half_life=4,
    link=0.5,
    link_half_life=8,
)


def fit(results: pl.DataFrame, before_year: int = 2028, tables: Tables | None = None) -> Model:
    """Learn from every election before `before_year`, the election to forecast."""
    return _fit(results, Office.SENATE, before_year, SETTINGS, tables or Tables.load())


def seats_2028(results: pl.DataFrame, tables: Tables | None = None) -> list[Seat]:
    """The seats on the November 2028 ballot, from models/data/senate_seats_2028.csv."""
    tables = tables or Tables.load()
    history = History(results.filter(pl.col("year") < 2028), Office.SENATE, tables)
    seats = []
    for up in tables.senate_2028:
        given, _, last = (up.incumbent or "").partition(" ")
        code = f"{up.state}-{up.senate_class}"
        # Everyone named has won the seat. Tennessee's appointee isn't named, and hasn't.
        elected = up.incumbent is not None
        race = history.last_race(code, 2028)
        note = None
        if elected and race and race.winner_name and not same_person(race.winner_name, last, given):
            note = (
                f"{up.incumbent} won this seat after {race.year}. We don't hold that result, so no past margin is used."
            )
        seats.append(
            history.describe(up.state, up.special, code, 2028, up.holder, up.incumbent, up.running, elected, note)
        )
    return seats


def simulate(sims: PresidentialSims, model: Model, seats: list[Seat], seed: int) -> SeatSims:
    """A margin for each seat in each presidential simulation. Use one seed for both offices, so they share a year."""
    return draw(sims, model, seats, seed, experimental=False)


def control(seat_sims: SeatSims, sims: PresidentialSims, not_up: dict[str, int] | None = None) -> ChamberTotals:
    """Seats and control. At 50-50 the vice president, of the simulated president's party, decides."""
    return count(seat_sims, not_up or NOT_UP_2028, tie_to_d=sims.winner_d)
