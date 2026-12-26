"""The committed tables the Senate and House models read (models/data/README.md says where each came from)."""

from dataclasses import dataclass, replace
from datetime import date
from pathlib import Path

import polars as pl

DATA = Path(__file__).resolve().parents[2] / "data"
OTHER_PARTY = {"D": "R", "R": "D"}


def election_day(year: int) -> date:
    """The Tuesday after the first Monday in November."""
    return next(date(year, 11, d) for d in range(2, 9) if date(year, 11, d).weekday() == 1)


@dataclass(frozen=True)
class Holder:
    seat: str
    """ "PA-3" is Pennsylvania's Class 3 Senate seat; "PA-03" is its third House district."""
    last: str
    given: str
    caucus: str | None
    """D or R, the party they sit with. None for an independent who sits with neither."""
    start: date
    end: date
    appointed: bool


@dataclass(frozen=True)
class Independent:
    """An independent who won. They count as the party they sit with, whichever party that is."""

    name: str
    caucus: str
    votes: int


@dataclass(frozen=True)
class SeatUp:
    """A Senate seat on the 2028 ballot."""

    state: str
    senate_class: int
    holder: str
    incumbent: str | None
    running: str
    """running, retiring or unknown."""
    special: bool


@dataclass(frozen=True)
class Tables:
    holders: dict[str, tuple[Holder, ...]]
    independents: dict[tuple[int, str, bool], Independent]
    special_class: dict[tuple[int, str], int]
    ranked_choice: dict[tuple[int, str], str]
    """The winner's party where later rounds decided it and the winner isn't in `holders` yet (2026)."""
    midterm_president: dict[int, str]
    senate_2028: tuple[SeatUp, ...]

    @classmethod
    def load(cls, folder: Path = DATA) -> "Tables":
        def rows(name: str) -> list[dict]:
            return pl.read_csv(folder / name).to_dicts()

        holders: dict[str, list[Holder]] = {}
        for r in rows("senate_history_holders.csv") + rows("house_holders.csv"):
            start, end = date.fromisoformat(r["start"]), date.fromisoformat(r["end"])
            held = Holder(r["seat"], r["last"], r["given"], r["caucus"] or None, start, end, bool(r["appointed"]))
            holders.setdefault(r["seat"], []).append(held)
        return cls(
            holders={seat: tuple(hs) for seat, hs in holders.items()},
            independents={
                (r["year"], r["place"], bool(r["special"])): Independent(r["name"], r["caucus"], r["votes"])
                for r in rows("senate_history_independents.csv") + rows("house_independents.csv")
            },
            special_class={(r["year"], r["state"]): r["class"] for r in rows("senate_history_specials.csv")},
            ranked_choice={(r["year"], r["place"]): r["winner_party"] for r in rows("house_ranked_choice.csv")},
            midterm_president={r["year"]: r["president_party"] for r in rows("house_midterm_presidents.csv")},
            senate_2028=tuple(
                SeatUp(r["state"], r["class"], r["holder"], r["incumbent"], r["running"], bool(r["special"]))
                for r in rows("senate_seats_2028.csv")
            ),
        )

    def holder_on(self, seat: str, day: date) -> Holder | None:
        return next((h for h in self.holders.get(seat, ()) if h.start <= day <= h.end), None)

    def swap(self) -> "Tables":
        """The same history with the parties exchanged, for the party-swap tests."""

        def other(party: str | None) -> str | None:
            return OTHER_PARTY[party] if party else None

        return Tables(
            {s: tuple(replace(h, caucus=other(h.caucus)) for h in hs) for s, hs in self.holders.items()},
            {k: replace(i, caucus=OTHER_PARTY[i.caucus]) for k, i in self.independents.items()},
            self.special_class,
            {k: OTHER_PARTY[p] for k, p in self.ranked_choice.items()},
            {y: OTHER_PARTY[p] for y, p in self.midterm_president.items()},
            tuple(replace(s, holder=OTHER_PARTY[s.holder]) for s in self.senate_2028),
        )
