"""How the Senate and House settings were chosen, on elections up to 2014 only.

    uv run python -m whitehall.congress.tune

Each election is predicted from the ones before it. The presidential result that year is taken as known (in a midterm,
the House national margin is), so this scores the step from the presidential race to the seats and nothing else.
2016 to 2024 are held out: nothing here reads them.
"""

from collections import Counter
from dataclasses import dataclass, replace
from itertools import product
from math import inf, log, pi, sqrt

import numpy as np
import polars as pl
from scipy.stats import norm

from whitehall.common.results import results_from_files
from whitehall.common.types import Office
from whitehall.congress import house, senate
from whitehall.congress.features import History, Row, house_national
from whitehall.congress.model import Settings, expected, fit_rows, national_link
from whitehall.congress.tables import Tables

LAST_TUNING_YEAR = 2014
TARGETS = {Office.SENATE: range(1988, 2015, 2), Office.HOUSE: range(2006, 2015, 2)}
"""The first years with three elections (Senate) or one (House, whose lines we vouch for from 2002) to learn from."""


@dataclass(frozen=True)
class Score:
    seats: int
    error: float
    """Average miss, points."""
    called: float
    """Share of seats given to the right party."""
    brier: float
    log_score: float
    """Average log density of the result: higher is better. It punishes both misses and wrong ranges."""
    covered: float
    """Share of results inside the 80% range."""


def _score(mean: np.ndarray, sd: np.ndarray, actual: np.ndarray) -> Score:
    chance = norm.cdf(mean / sd)
    return Score(
        seats=len(actual),
        error=float(np.abs(mean - actual).mean()),
        called=float(((mean > 0) == (actual > 0)).mean()),
        brier=float(((chance - (actual > 0)) ** 2).mean()),
        log_score=float((-0.5 * ((actual - mean) / sd) ** 2 - np.log(sd) - 0.5 * log(2 * pi)).mean()),
        covered=float((np.abs(actual - mean) < norm.ppf(0.9) * sd).mean()),
    )


class Past:
    """The tuning elections, read once. A race's inputs never use anything after it, so slicing by year is honest."""

    def __init__(self, results: pl.DataFrame, office: Office, tables: Tables) -> None:
        self.results = results.filter(pl.col("year") <= LAST_TUNING_YEAR)
        self.office = office
        history = History(self.results, office, tables)
        self.rows, _ = history.rows(LAST_TUNING_YEAR + 1)
        self.president, self.house = history.leans.national, history.house

    def predictions(self, settings: Settings) -> list[tuple[Row, float, float]]:
        out = []
        for year in TARGETS[self.office]:
            earlier = [r for r in self.rows if r.year < year]
            model = fit_rows(earlier, Counter(), before(self.results, year), self.office, year, settings)
            nation = self.house[year] if model.midterm else model.link * self.president[year]
            shared = model.office_sd**2 + (0 if model.midterm else model.link_sd**2)
            for row in (r for r in self.rows if r.year == year):
                mean = nation + expected(model, row.seat, row.lean, float(row.seat.running == "running"))
                out.append((row, float(mean), sqrt(shared + model.seat_sd[row.seat.evidence] ** 2)))
        return out

    def score(self, settings: Settings) -> Score:
        rows, mean, sd = zip(*self.predictions(settings), strict=True)
        return _score(np.array(mean), np.array(sd), np.array([r.margin for r in rows]))

    def rivals(self) -> dict[str, Score]:
        """Each guesses a margin; its range is its own average miss on earlier elections."""
        guesses = {
            "same party holds": lambda r, n: 15.0 * (1 if r.seat.holder == "D" else -1),
            "same as last time": lambda r, n: self._last_margin(r),
            "state lean + national swing": lambda r, n: r.lean + n,
        }
        out = {}
        for name, guess in guesses.items():
            means, sds, actual = [], [], []
            for year in TARGETS[self.office]:
                usual = [guess(r, self._nation(r.year)) - r.margin for r in self.rows if r.year < year]
                for r in (r for r in self.rows if r.year == year):
                    means.append(guess(r, self._nation(year)))
                    sds.append(sqrt(np.mean(np.square(usual))))
                    actual.append(r.margin)
            out[name] = _score(np.array(means), np.array(sds), np.array(actual))
        return out

    def _nation(self, year: int) -> float:
        return self.president[year] if year % 4 == 0 else self.house[year]

    def _last_margin(self, r: Row) -> float:
        # Without a last margin, the party holding it by a typical margin.
        return r.seat.last_margin if r.seat.last_margin is not None else 15.0 * (1 if r.seat.holder == "D" else -1)


def before(results: pl.DataFrame, year: int) -> pl.DataFrame:
    return results.filter(pl.col("year") < year)


def link_score(results: pl.DataFrame, settings: Settings) -> float:
    """How well past presidential margins gave the House national margin, 1992 to 2012."""
    president = History(before(results, LAST_TUNING_YEAR + 1), Office.HOUSE, Tables.load()).leans.national
    actual = house_national(before(results, LAST_TUNING_YEAR + 1))
    scores = []
    for year in range(1992, 2013, 4):
        link, sd = national_link(before(results, year), year, settings)
        scores.append(-0.5 * ((actual[year] - link * president[year]) / sd) ** 2 - log(sd) - 0.5 * log(2 * pi))
    return float(np.mean(scores))


INPUTS = (
    ("lean", "past"),
    ("lean", "past", "incumbent"),
    ("lean", "past", "elected_incumbent"),
    ("lean", "past", "incumbent", "past_incumbent"),
    ("lean", "past", "elected_incumbent", "past_incumbent"),
    ("lean", "past", "incumbent", "past_incumbent", "held"),
    ("lean", "past", "elected_incumbent", "past_incumbent", "held"),
)
INPUTS_WITHOUT_PAST = (
    ("lean", "incumbent"),
    ("lean", "elected_incumbent"),
    ("lean", "held"),
    ("lean", "incumbent", "held"),
    ("lean", "elected_incumbent", "held"),
)
HALF_LIVES = (4.0, 8.0, 16.0, inf)


def main() -> None:
    results, tables = results_from_files().filter(pl.col("year") <= LAST_TUNING_YEAR), Tables.load()
    print("House national margin from the presidential one")
    links = {
        (link, life): link_score(results, replace(house.SETTINGS, link=link, link_half_life=life))
        for link, life in product((0.5, 1.0, None), HALF_LIVES)
    }
    for (link, life), score in sorted(links.items(), key=lambda kv: -kv[1]):
        print(f"  {score:7.3f}  link {link or 'estimated'}, half-life {life:g}")
    for office, chosen in ((Office.SENATE, senate.SETTINGS), (Office.HOUSE, house.SETTINGS)):
        past = Past(results, office, tables)
        tried = {
            s: past.score(s)
            for s in [
                *(
                    replace(chosen, half_life=life, with_past=a, without_past=b)
                    for life, a, b in product(HALF_LIVES, INPUTS, INPUTS_WITHOUT_PAST)
                ),
                *(replace(chosen, shared_half_life=life) for life in HALF_LIVES),
            ]
        }
        print(f"\n{office}: {len(tried)} settings tried")
        for s, score in sorted(tried.items(), key=lambda kv: -kv[1].log_score)[:12]:
            print(f"  {score.log_score:.4f} {score.error:5.2f} {s.half_life:g}/{s.shared_half_life:g}", end=" ")
            print("+".join(s.with_past), "|", "+".join(s.without_past))
        print("chosen:", chosen)
        for name, score in {"model": past.score(chosen), **past.rivals()}.items():
            print(f"  {name:28}", score)


if __name__ == "__main__":
    main()
