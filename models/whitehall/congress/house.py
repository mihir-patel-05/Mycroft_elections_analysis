"""The House half of model 5: 435 districts, drawn on the presidential simulations. Experimental.

We hold no presidential results by district and no votes on lines drawn since the last election. So a district is
forecast from its own last race on the same lines and its state's lean, and one without such a race isn't forecast.
2028's lines may still change (issue #162).
"""

from dataclasses import dataclass

import polars as pl

from whitehall.common.types import Office, PresidentialSims
from whitehall.congress.chamber import ChamberTotals, count
from whitehall.congress.features import History, Seat
from whitehall.congress.model import Model, SeatSims, Settings, draw
from whitehall.congress.model import fit as _fit
from whitehall.congress.tables import Tables

METHOD = "house-sim-v1"
SEATS = 435
SETTINGS = Settings(
    half_life=8,
    with_past=("lean", "past", "incumbent", "past_incumbent", "held"),
    without_past=("lean", "incumbent", "held"),
    shared_half_life=8,
    link=0.5,
    link_half_life=8,
)


@dataclass(frozen=True)
class Coverage:
    forecast: int
    insufficient: int
    without_past_margin: int
    """Forecast, but from the party holding it: the last race had no two-party margin."""
    reasons: dict[str, int]


def fit(results: pl.DataFrame, before_year: int = 2028, tables: Tables | None = None) -> Model:
    """Learn from elections before `before_year`, the election to forecast, on lines we can vouch for."""
    return _fit(results, Office.HOUSE, before_year, SETTINGS, tables or Tables.load())


def seats_2028(results: pl.DataFrame, tables: Tables | None = None) -> list[Seat]:
    """All 435 districts, on the newest lines we know. Nobody's plans for 2028 are recorded, so `running` is unknown.

    A district missing from the newest results is still a seat: it is listed, without a forecast.
    """
    history = History(results.filter(pl.col("year") < 2028), Office.HOUSE, tables or Tables.load())
    newest = max(r.year for r in history.races)
    seats = []
    # The 2020 Census gave every state its number of districts until 2032.
    for place in sorted({r.place for r in history.races if r.year in (newest, newest - 2)}):
        held = history.incumbent(place, 2028)
        name = f"{held[1]} {held[0]}" if held else None
        seats.append(
            history.describe(place, False, place, 2028, held[2] if held else None, name, "unknown", bool(held))
        )
    return seats


def coverage(seats: list[Seat]) -> Coverage:
    reasons: dict[str, int] = {}
    for seat in seats:
        if seat.evidence == "none":
            key = seat.reason or ""
            reasons[key] = reasons.get(key, 0) + 1
    missing = sum(reasons.values())
    return Coverage(len(seats) - missing, missing, sum(s.evidence == "no_margin" for s in seats), reasons)


def simulate(sims: PresidentialSims, model: Model, seats: list[Seat], seed: int) -> SeatSims:
    """A margin for each district in each presidential simulation. Use the Senate's seed, so they share a year."""
    return draw(sims, model, seats, seed, experimental=True)


def control(seat_sims: SeatSims) -> ChamberTotals:
    """Seats and control, only when every district has a forecast. 435 is odd, so there are no ties."""
    if (n := len(seat_sims.seats)) != SEATS:
        return ChamberTotals(
            Office.HOUSE, "not_available", f"{n} districts are listed, not {SEATS}.", seat_sims.experimental, 0, n
        )
    return count(seat_sims, {"D": 0, "R": 0})
