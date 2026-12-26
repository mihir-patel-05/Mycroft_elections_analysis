"""How a forecast of a past election is scored, and the simple rivals it has to beat.

The rivals guess every place's margin from the last result there (two-party points):
- same_as_last_time: the same margin again.
- uniform_swing: moved by one amount everywhere, so the nation lands on the MODEL'S OWN national margin.
- even_race: moved by one amount everywhere, so the nation is tied.

A rival has no error size of its own, so it borrows the model's: it gets the model's simulations, moved so each place is
centred on the rival's guess. Its chances and the model's then differ only by where they are centred. The points-based
scores (margin_rmse, margin_bias_d, national_error, lean_rmse, seats_error) don't depend on this.

Fifty states in one year are not fifty tests: they share one national miss. So every score is for one election, and
`pooled` averages are read next to the number of elections behind them.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from itertools import pairwise

import numpy as np

from whitehall.common.runs import BacktestScore
from whitehall.common.types import Office

METRICS = {
    "margin_rmse": "Typical miss of a place's margin (root mean square), points. Lower is better.",
    "margin_bias_d": "Average miss with its sign, forecast minus result. Above 0: too good for Democrats.",
    "brier": "Average squared distance of the chances from what happened, 0 to 1. Lower is better; 50-50 scores 0.25.",
    "log_score": "Average of -ln(the chance given to what happened). Lower is better; 50-50 scores 0.69.",
    "called": "Share of places where the likelier winner won. An exact 50-50 counts half.",
    "coverage_50": "Share of results inside the 50% range. Should be near 0.50. No rival: ranges are the model's own.",
    "coverage_80": "The same for the 80% range.",
    "coverage_95": "The same for the 95% range.",
    "national_error": "The national margin, forecast minus result. President: popular vote. Congress: the House vote.",
    "lean_rmse": "President only: typical miss of the states against the nation, as if the national margin were known.",
    "winner_brier": "President only: the Brier score of the chance of winning the electoral vote.",
    "chamber_brier": "Congress only: the Brier score of the chance of controlling the chamber.",
    "seats_error": "Congress only: Democratic seats, forecast average minus result.",
}
"""A stored name adds the view: "brier@90d" is the Brier score of the forecast made 90 days before."""

RIVALS = ("same_as_last_time", "uniform_swing", "even_race")
LEVELS = (0.5, 0.8, 0.95)

FIRST_YEAR = {Office.PRESIDENT: 1984, Office.SENATE: 1988, Office.HOUSE: 2006}
"""The first election with enough earlier ones to learn from. The Senate's and House's are those of congress/tune.py."""
LAST_TUNED = {Office.PRESIDENT: 2012, Office.SENATE: 2014, Office.HOUSE: 2014}
LAST_YEAR = 2024


def split_of(office: Office, year: int) -> str:
    """ "tuned_on" or "held_out", as fixed in specs/022-forecast-models/spec.md."""
    return "tuned_on" if year <= LAST_TUNED[office] else "held_out"


def years(office: Office, *, held_out: bool = False) -> list[int]:
    """The elections to score. The held-out ones only when asked for by name."""
    step = 4 if office == Office.PRESIDENT else 2
    return list(range(FIRST_YEAR[office], (LAST_YEAR if held_out else LAST_TUNED[office]) + 1, step))


def check_allowed(office: Office, year: int, held_out: bool) -> None:
    if split_of(office, year) == "held_out" and not held_out:
        raise PermissionError(
            f"{office} {year} is held out. Pass held_out=True to score it, and change no setting after"
        )


def brier(chance: np.ndarray, won: np.ndarray) -> float:
    return float(np.mean((np.asarray(chance, float) - won) ** 2))


def log_score(chance: np.ndarray, won: np.ndarray, n_sims: int) -> float:
    """A chance of 0 or 1 is read as half a simulation away from it, so one surprise can't make the score infinite."""
    p = np.clip(np.asarray(chance, float), 0.5 / n_sims, 1 - 0.5 / n_sims)
    return float(np.mean(-np.log(np.where(won, p, 1 - p))))


def rmse(errors: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(errors))))


def called(chance: np.ndarray, won: np.ndarray) -> float:
    chance = np.asarray(chance, float)
    return float(np.mean(np.where(chance == 0.5, 0.5, (chance > 0.5) == won)))


def coverage(draws: np.ndarray, actual: np.ndarray, level: float) -> float:
    low, high = np.quantile(draws, [(1 - level) / 2, (1 + level) / 2], axis=0)
    return float(np.mean((actual >= low) & (actual <= high)))


def recentre(draws: np.ndarray, centre: np.ndarray | float) -> np.ndarray:
    """The same errors around another guess."""
    return draws - draws.mean(axis=0) + centre


def place_scores(draws: np.ndarray, actual: np.ndarray) -> dict[str, float]:
    """`draws` is (simulations, places) and `actual` the margins that happened, D minus R."""
    chance, won, errors = (draws > 0).mean(axis=0), actual > 0, draws.mean(axis=0) - actual
    return {
        "margin_rmse": rmse(errors),
        "margin_bias_d": float(errors.mean()),
        "brier": brier(chance, won),
        "log_score": log_score(chance, won, len(draws)),
        "called": called(chance, won),
    }


@dataclass(frozen=True)
class View:
    """One election seen from one day. Turns numbers into rows with the right labels."""

    office: Office
    year: int
    days_left: int

    def rows(self, name: str, value: float, n: int, rivals: Mapping[str, float] | None = None) -> list[BacktestScore]:
        if name not in METRICS:
            raise KeyError(f"{name} is not documented in METRICS")
        metric, split = f"{name}@{self.days_left}d", split_of(self.office, self.year)
        pairs = list(rivals.items()) if rivals else [(None, None)]
        return [BacktestScore(self.office, self.year, split, metric, value, n, r, v) for r, v in pairs]

    def score_places(
        self, draws: np.ndarray, actual: np.ndarray, rivals: Mapping[str, np.ndarray]
    ) -> list[BacktestScore]:
        n = len(actual)
        ours = place_scores(draws, actual)
        theirs = {name: place_scores(recentre(draws, centre), actual) for name, centre in rivals.items()}
        out = []
        for metric, value in ours.items():
            out += self.rows(metric, value, n, {name: scores[metric] for name, scores in theirs.items()})
        for level in LEVELS:
            out += self.rows(f"coverage_{level * 100:.0f}", coverage(draws, actual, level), n)
        return out


# Calibration


@dataclass(frozen=True)
class Calls:
    """What one forecast said of each place, and what happened: calibration needs it and a score can't give it back."""

    view: View
    places: tuple[str, ...]
    chance_d: np.ndarray
    margin: np.ndarray
    actual: np.ndarray

    @classmethod
    def of(cls, view: View, places: Sequence[str], draws: np.ndarray, actual: np.ndarray) -> "Calls":
        return cls(view, tuple(places), (draws > 0).mean(axis=0), draws.mean(axis=0), actual)

    @property
    def won_d(self) -> np.ndarray:
        return self.actual > 0


@dataclass(frozen=True)
class CalibrationBin:
    low: float
    high: float
    n: int
    elections: int
    said: float | None
    """The average chance given to the favorite. None, with `happened`, when there are too few forecasts to say."""
    happened: float | None


BIN_EDGES = (0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1.0)
MIN_IN_BIN = 20


def calibration(calls: Sequence[Calls], edges: Sequence[float] = BIN_EDGES) -> list[CalibrationBin]:
    """Of the favorites given about 70%, how many won? By favorite, not by party, so a party swap changes nothing."""
    if not calls:
        return []
    chance = np.concatenate([c.chance_d for c in calls])
    won = np.concatenate([c.won_d for c in calls])
    year = np.concatenate([np.full(len(c.won_d), c.view.year) for c in calls])
    favorite = np.maximum(chance, 1 - chance)
    right = np.where(chance == 0.5, 0.5, (chance > 0.5) == won)
    # The last edge is included; each other one belongs to the bin above it.
    at = np.clip(np.searchsorted(edges, favorite, side="right") - 1, 0, len(edges) - 2)
    out = []
    for i, (low, high) in enumerate(pairwise(edges)):
        here = at == i
        n = int(here.sum())
        enough = n >= MIN_IN_BIN
        out.append(
            CalibrationBin(
                low,
                high,
                n,
                len(np.unique(year[here])),
                float(favorite[here].mean()) if enough else None,
                float(right[here].mean()) if enough else None,
            )
        )
    return out


@dataclass(frozen=True)
class Surprise:
    view: View
    place: str
    chance: float
    """The chance given to the party that lost."""
    margin: float
    actual: float


def surprises(calls: Sequence[Calls], at_least: float = 0.9) -> list[Surprise]:
    """Every loss by a favorite given `at_least` this chance, the surest first."""
    found = []
    for c in calls:
        lost = np.where(c.won_d, 1 - c.chance_d, c.chance_d)
        for i in np.flatnonzero(lost >= at_least):
            found.append(Surprise(c.view, c.places[i], float(lost[i]), float(c.margin[i]), float(c.actual[i])))
    return sorted(found, key=lambda s: -s.chance)


# Several elections together


@dataclass(frozen=True)
class Pooled:
    value: float
    rivals: dict[str, float]
    n: int
    elections: int


SQUARED = ("margin_rmse", "lean_rmse", "national_error", "seats_error")
"""Pooled as a root mean square, so signs don't cancel. The rest are plain averages."""


def pooled(scores: Sequence[BacktestScore], office: Office, split: str, metric: str, days_left: int) -> Pooled | None:
    """One number over the elections of a split, each place counting once. None when nothing was scored."""
    chosen = [s for s in scores if (s.office, s.split, s.metric) == (office, split, f"{metric}@{days_left}d")]
    if not chosen:
        return None

    def average(pairs: list[tuple[float, int]]) -> float:
        values, n = np.array(pairs, dtype=float).T
        if metric in SQUARED:
            return float(np.sqrt(np.average(values**2, weights=n)))
        return float(np.average(values, weights=n))

    ours = {s.year: (s.value, s.n) for s in chosen}
    rivals = {r: average([(s.rival_value, s.n) for s in chosen if s.rival == r]) for r in RIVALS
              if any(s.rival == r for s in chosen)}  # fmt: skip
    return Pooled(average(list(ours.values())), rivals, sum(n for _, n in ours.values()), len(ours))
