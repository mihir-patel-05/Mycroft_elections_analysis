"""Past presidential elections as the lean reads them: margins relative to the nation, and nominees' home states."""

from dataclasses import dataclass
from functools import cache
from pathlib import Path

import numpy as np
import polars as pl

from whitehall.common.places import STATES
from whitehall.common.results import national_margins

HOME_STATES = Path(__file__).resolve().parents[2] / "data" / "home_states.csv"


@dataclass(frozen=True)
class History:
    """One row per election, oldest first; one column per state, in the order of STATES."""

    years: tuple[int, ...]
    relative: np.ndarray
    """The state's two-party margin minus the nation's."""
    home: np.ndarray
    """+1 in the Democratic nominee's home state, -1 in the Republican's, 0 elsewhere (and when both are from one)."""
    size: np.ndarray
    """The state's share of the national two-party vote. The shares of an election add up to 1."""

    def before(self, year: int) -> "History":
        n = sum(y < year for y in self.years)
        return History(self.years[:n], self.relative[:n], self.home[:n], self.size[:n])


def read_history(results: pl.DataFrame, before_year: int) -> History:
    """Every presidential election before `before_year`. Later ones are dropped before anything is computed."""
    races = results.filter(pl.col("office") == "PRESIDENT", pl.col("year") < before_year)
    national = national_margins(races)
    years = tuple(sorted(national))
    relative = np.empty((len(years), len(STATES)))
    home = np.zeros_like(relative)
    size = np.empty_like(relative)
    for i, year in enumerate(years):
        race = races.filter(pl.col("year") == year)
        margins = dict(race.select("place", "margin").iter_rows())
        missing = [s for s in STATES if margins.get(s) is None]
        if missing:
            raise ValueError(f"{year} has no presidential margin for {', '.join(missing)}")
        relative[i] = [margins[s] - national[year] for s in STATES]
        votes = {s: d + r for s, d, r in race.select("place", "votes_d", "votes_r").iter_rows()}
        size[i] = [votes[s] / sum(votes[s] for s in STATES) for s in STATES]
        names = race.row(0, named=True)
        for sign, name in ((1, names["name_d"]), (-1, names["name_r"])):
            home[i, STATES.index(_home_state(year, name))] += sign
    return History(years, relative, home, size)


@cache
def _presidential_home_states() -> dict[tuple[int, str], str]:
    table = pl.read_csv(HOME_STATES).filter(pl.col("office") == "PRESIDENT")
    return {(y, _surname(name)): state for y, name, state in table.select("year", "name", "home_state").iter_rows()}


def _home_state(year: int, name: str) -> str:
    # Looked up by name, not by party, so it stays right when a test swaps the parties.
    state = _presidential_home_states().get((year, _surname(name)))
    if state is None:
        raise ValueError(f"{HOME_STATES.name} has no home state for {name} in {year}")
    return state


def _surname(name: str) -> str:
    """ "Albert Gore, Jr." -> "GORE", "GEORGE H.W. BUSH" -> "BUSH"."""
    words = name.upper().replace(",", " ").replace(".", " ").split()
    return [w for w in words if w not in {"JR", "SR", "II", "III"}][-1]
