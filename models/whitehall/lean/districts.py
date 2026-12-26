"""How Maine's and Nebraska's districts vote compared with their own state."""

from dataclasses import dataclass
from pathlib import Path

import polars as pl

from whitehall.common.results import two_party_margin

DISTRICT_RESULTS = Path(__file__).resolve().parents[2] / "data" / "presidential_districts.csv"


@dataclass(frozen=True)
class Offset:
    """A district's margin minus its state's, averaged over past elections."""

    mean: float
    elections: tuple[int, ...]


def load_districts() -> pl.DataFrame:
    return pl.read_csv(DISTRICT_RESULTS)


def swap_district_parties(districts: pl.DataFrame) -> pl.DataFrame:
    """The same table with the parties exchanged, for the party-swap tests."""
    return districts.rename({"votes_d": "votes_r", "votes_r": "votes_d"}).select(districts.columns)


def offsets_by_year(districts: pl.DataFrame, before_year: int) -> dict[str, dict[int, float]]:
    """{"ME-02": {2008: -6.2, ...}}.

    The state's margin is its districts added together, not the statewide file: the two sometimes count different
    ballots (Maine in 2004), and the difference would be read as a lean.
    """
    past = districts.filter(pl.col("year") < before_year).with_columns(state=pl.col("district").str.slice(0, 2))
    state = {
        (y, s): two_party_margin(d, r)
        for y, s, d, r in past.group_by("year", "state").agg(pl.sum("votes_d"), pl.sum("votes_r")).iter_rows()
    }
    offsets: dict[str, dict[int, float]] = {}
    for year, s, place, d, r in past.select("year", "state", "district", "votes_d", "votes_r").sort("year").iter_rows():
        margin, whole = two_party_margin(d, r), state[year, s]
        if margin is not None and whole is not None:
            offsets.setdefault(place, {})[year] = margin - whole
    return offsets


def average_offset(by_year: dict[int, float], elections: int, decay: float) -> Offset | None:
    """The last few elections we have for the district, weighted as the states' are. None without any."""
    years = sorted(by_year, reverse=True)[:elections]
    if not years:
        return None
    weights = [decay**i for i in range(len(years))]
    mean = sum(w * by_year[y] for w, y in zip(weights, years, strict=True)) / sum(weights)
    return Offset(mean, tuple(sorted(years)))
