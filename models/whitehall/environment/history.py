"""The three history tables, and what someone could have known from them on a given day."""

from dataclasses import dataclass
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

import polars as pl

from whitehall.common.results import two_party_margin

DATA = Path(__file__).resolve().parents[2] / "data"

PUBLICATION_LAG_DAYS = 10
"""A past approval poll counts as known this long after its last interview. Older polls often took a week or more."""
APPROVAL_WINDOW_DAYS = 30
"""Polls this close to the newest one are averaged with it, the same window as the site's own average."""


@dataclass(frozen=True)
class Reading:
    """A number and the day it was measured (approval) or published (growth)."""

    value: float
    day: date
    period: str | None = None


@dataclass(frozen=True)
class Election:
    year: int
    day: date
    margin: float
    """D minus R, two-party points."""
    president_party: str
    terms: int
    """Terms in a row the president's party has held the White House, counting the one that is ending."""
    president_ran: bool
    withdrew_on: date | None
    """The day a president who could have run said they wouldn't."""

    def on_ballot_as_known(self, day: date) -> bool:
        return self.president_ran or (self.withdrew_on is not None and day < self.withdrew_on)


@dataclass(frozen=True, eq=False)
class History:
    """Compared by identity, so a fit on it can be cached. Don't change the tables in place."""

    elections: tuple[Election, ...]
    approval: pl.DataFrame
    gdp: pl.DataFrame

    def approval_on(self, day: date) -> Reading | None:
        """Net approval of whoever was president, from the newest polls published by `day`."""
        known = self.approval.filter(
            pl.col("end_date") <= day - timedelta(PUBLICATION_LAG_DAYS), pl.col("disapprove").is_not_null()
        )
        if known.is_empty():
            return None
        newest = known["end_date"].max()
        president = known.filter(pl.col("end_date") == newest)["president"][0]
        polls = known.filter(
            pl.col("president") == president, pl.col("end_date") > newest - timedelta(APPROVAL_WINDOW_DAYS)
        )
        return Reading(float((polls["approve"] - polls["disapprove"]).mean()), newest)

    def growth_on(self, day: date, measure: str) -> Reading | None:
        """Real growth as the newest GDP release said by `day`."""
        known = self.gdp.filter(pl.col("known_on") <= day, pl.col(measure).is_not_null()).sort("known_on")
        if known.is_empty():
            return None
        row = known.row(-1, named=True)
        return Reading(row[measure], row["known_on"], row["period"])


@lru_cache
def load_history(folder: Path = DATA) -> History:
    elections = pl.read_csv(folder / "national_elections.csv", try_parse_dates=True)
    return History(
        elections=tuple(
            Election(
                year=r["year"],
                day=r["election_day"],
                margin=two_party_margin(r["votes_d"], r["votes_r"]),
                president_party=r["president_party"],
                terms=r["terms_in_a_row"],
                president_ran=r["president_on_ballot"],
                withdrew_on=r["president_withdrew_on"],
            )
            for r in elections.sort("year").iter_rows(named=True)
        ),
        approval=pl.read_csv(folder / "approval_history.csv", try_parse_dates=True),
        gdp=pl.read_csv(folder / "gdp_vintages.csv", try_parse_dates=True),
    )


def swap_parties(history: History) -> History:
    """The same history with the parties exchanged, for the party-swap tests."""
    other = {"D": "R", "R": "D"}
    return History(
        elections=tuple(
            Election(e.year, e.day, -e.margin, other[e.president_party], e.terms, e.president_ran, e.withdrew_on)
            for e in history.elections
        ),
        approval=history.approval.with_columns(pl.col("president_party").replace_strict(other)),
        gdp=history.gdp,
    )
