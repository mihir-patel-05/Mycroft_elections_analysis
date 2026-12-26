"""The one formula behind the Senate and the House, its error, and how it is drawn on the presidential simulations.

    seat margin = House national margin + office error
                + a * the state's relative lean        (in a simulation: its presidential margin minus the nation's)
                + b * the seat's past margin           (relative to the nation and the state when it voted)
                + c * incumbent running + d * incumbent ran last time
                + the seat's own error

    House national margin = g * presidential national margin + error

There is no intercept: a constant would be a standing bonus for one party. Slopes come from differences between seats
within one election, so a national swing can't be mistaken for them. A seat whose last race gives no two-party margin
uses `held` (which party holds it) in place of the past.
"""

from collections import Counter
from dataclasses import dataclass
from math import inf, sqrt

import numpy as np
import polars as pl

from whitehall.common.results import national_margins
from whitehall.common.types import Office, PresidentialSims, SeatForecast
from whitehall.congress.features import SIGN, History, Row, Seat, house_national
from whitehall.congress.tables import Tables
from whitehall.forecast.president import MAX_MARGIN

LOW, HIGH = 0.1, 0.9
SHARED_DF = 5
"""Tails for the errors all seats share. They come from a handful of elections, so they are fatter than normal."""


@dataclass(frozen=True)
class Settings:
    """Chosen in tune.py on elections up to 2014. Not to be changed because of a held-out score."""

    half_life: float
    """Years after which a past election counts half in the slopes and the seat error."""
    with_past: tuple[str, ...]
    without_past: tuple[str, ...]
    shared_half_life: float = inf
    """The same for the errors all seats share."""
    link: float | None = None
    """How much of the presidential margin reaches the House national margin. None: estimated."""
    link_half_life: float = 16


@dataclass(frozen=True)
class Model:
    office: Office
    year: int
    slopes: dict[str, dict[str, float]]
    """By kind of evidence, then by input."""
    seat_sd: dict[str, float]
    office_sd: float
    """How far the whole office lands from the House national margin."""
    link: float
    link_sd: float
    """How far the House national margin lands from `link` times the presidential one. Both are unused in a midterm."""
    runs_again: float
    """How often an incumbent was on the ballot, for seats where nobody has said."""
    races_used: int
    left_out: dict[str, int]

    @property
    def midterm(self) -> bool:
        return self.year % 4 != 0


@dataclass(frozen=True)
class SeatSims:
    """Senate or House draws. Row i is the same simulation as row i of the presidential draws."""

    office: Office
    seats: tuple[Seat, ...]
    margins: np.ndarray
    """(simulations, seats), points. A column of NaN is a seat we can't forecast."""
    national: np.ndarray
    """(simulations,) the House national margin, the same for both offices when the seed is the same."""
    seed: int
    experimental: bool = False


def inputs(seat: Seat, lean: float) -> dict[str, float]:
    side = SIGN[seat.holder]
    runs = side if seat.running == "running" else 0
    return {
        "lean": lean,
        "past": seat.past or 0.0,
        "incumbent": runs,
        "elected_incumbent": runs if seat.elected else 0,
        "past_incumbent": seat.past_incumbent,
        "held": side,
    }


def matrix(rows: list[Row], names: tuple[str, ...]) -> np.ndarray:
    return np.array([[inputs(r.seat, r.lean)[n] for n in names] for r in rows], dtype=float).reshape(-1, len(names))


def _decay(years: np.ndarray, target: int, half_life: float) -> np.ndarray:
    return 0.5 ** ((target - years) / half_life)


def _least_squares(x: np.ndarray, y: np.ndarray, w: np.ndarray, spent: int = 0) -> tuple[np.ndarray, float]:
    """Weighted slopes and the error's sd. `spent` counts the year averages already taken out of `y`."""
    root = np.sqrt(w)[:, None]
    slopes = np.linalg.lstsq(x * root, y * root[:, 0], rcond=None)[0]
    free = w.sum() ** 2 / (w**2).sum() - x.shape[1] - spent
    return slopes, sqrt(np.average((y - x @ slopes) ** 2, weights=w) * (1 + (x.shape[1] + spent) / max(free, 1)))


def _year_means(values: np.ndarray, years: np.ndarray) -> np.ndarray:
    out = np.empty_like(values)
    for year in np.unique(years):
        out[years == year] = values[years == year].mean(axis=0)
    return out


MIN_RACES = 20
"""How many races with a past margin a year needs before its shared error is measured."""


def _rms(errors: np.ndarray, weights: np.ndarray) -> float:
    """Size around zero, a little larger when few elections stand behind it."""
    count = weights.sum() ** 2 / (weights**2).sum()
    return sqrt(np.average(errors**2, weights=weights) * (1 + 1 / count))


def national_link(results: pl.DataFrame, before_year: int, settings: Settings) -> tuple[float, float]:
    """House national margin from the presidential one, and its error, over past presidential elections."""
    president, house = national_margins(results), house_national(results)
    years = np.array([y for y in president if y in house and y < before_year])
    p, h = np.array([president[y] for y in years]), np.array([house[y] for y in years])
    w = _decay(years, before_year, settings.link_half_life)
    link = settings.link if settings.link is not None else float((w * p * h).sum() / (w * p * p).sum())
    return link, _rms(h - link * p, w)


def fit(results: pl.DataFrame, office: Office, before_year: int, settings: Settings, tables: Tables) -> Model:
    """Learn from every election before `before_year`, which is also the election to forecast."""
    results = results.filter(pl.col("year") < before_year)
    history = History(results, office, tables)
    rows, left_out = history.rows(before_year)
    return fit_rows(rows, left_out, results, office, before_year, settings)


def fit_rows(
    rows: list[Row], left_out: Counter[str], results: pl.DataFrame, office: Office, before_year: int, settings: Settings
) -> Model:
    main = [r for r in rows if r.seat.evidence == "past_margin"]
    years = np.array([r.year for r in main])
    y = np.array([r.margin for r in main])
    x = matrix(main, settings.with_past)
    w = _decay(years, before_year, settings.half_life)
    x_within, y_within = x - _year_means(x, years), y - _year_means(y, years)
    slopes, sd = _least_squares(x_within, y_within, w, spent=len(np.unique(years)))
    level = {int(t): float((y - x @ slopes)[years == t].mean()) for t in np.unique(years)}

    # The House has enough seats without a past margin to learn from them alone. The Senate learns from every race.
    others = [r for r in rows if r.year in level and (office == Office.SENATE or r.seat.evidence == "no_margin")]
    other_years = np.array([r.year for r in others])
    rest = np.array([r.margin - level[r.year] for r in others])
    other_slopes, other_sd = _least_squares(
        matrix(others, settings.without_past), rest, _decay(other_years, before_year, settings.half_life)
    )

    house = house_national(results)
    # A handful of races says more about those seats than about the year. After new lines only at-large seats are left.
    counts = Counter(years.tolist())
    seen = np.array([t for t in sorted(level) if counts[t] >= MIN_RACES])
    off = np.array([level[t] - house[t] for t in seen])
    link, link_sd = national_link(results, before_year, settings)
    held = [r for r in rows if r.year in level]
    return Model(
        office=office,
        year=before_year,
        slopes={
            "past_margin": dict(zip(settings.with_past, map(float, slopes), strict=True)),
            "no_margin": dict(zip(settings.without_past, map(float, other_slopes), strict=True)),
        },
        seat_sd={"past_margin": sd, "no_margin": other_sd},
        office_sd=_rms(off, _decay(seen, before_year, settings.shared_half_life)),
        link=link,
        link_sd=link_sd,
        runs_again=float(np.mean([r.seat.running == "running" for r in held])),
        races_used=len(rows),
        left_out=dict(left_out),
    )


def expected(model: Model, seat: Seat, lean: float | np.ndarray, runs: float | np.ndarray) -> np.ndarray | float:
    """The seat's margin before the national margin and the errors. `runs` is 1 where the incumbent is on the ballot."""
    slopes = model.slopes[seat.evidence]
    side = SIGN[seat.holder] * runs
    values = {
        **inputs(seat, 0.0),
        "lean": lean,
        "incumbent": side,
        "elected_incumbent": side if seat.elected else 0.0,
    }
    return sum(slope * values[name] for name, slope in slopes.items())


def _pairs(errors: np.ndarray) -> np.ndarray:
    """Simulations 2k and 2k+1 get the same error with opposite signs, as in forecast/president.py."""
    out = np.empty((2 * len(errors), *errors.shape[1:]))
    out[0::2], out[1::2] = errors, -errors
    return out


def draw(sims: PresidentialSims, model: Model, seats: list[Seat], seed: int, *, experimental: bool) -> SeatSims:
    """One margin per seat per presidential simulation.

    In a midterm, `sims.national` is read as the House national margin itself (see backtest.midterm_sims).
    """
    n = len(sims.national)
    if n % 2:
        raise ValueError("The simulations must come in mirrored pairs")
    fat = sqrt((SHARED_DF - 2) / SHARED_DF)
    national = sims.national.astype(float)
    if not model.midterm:
        shared = np.random.default_rng([seed, 1])  # the same draw for both offices
        national = model.link * national + model.link_sd * fat * _pairs(shared.standard_t(SHARED_DF, n // 2))
    rng = np.random.default_rng([seed, 2 if model.office == Office.SENATE else 3])
    level = national + model.office_sd * fat * _pairs(rng.standard_t(SHARED_DF, n // 2))
    own = _pairs(rng.standard_normal((n // 2, len(seats))))
    chance = np.repeat(rng.random((n // 2, len(seats))), 2, axis=0)
    column = {unit: i for i, unit in enumerate(sims.units)}
    margins = np.full((n, len(seats)), np.nan)
    for j, seat in enumerate(seats):
        if seat.evidence == "none":
            continue
        lean = sims.margins[:, column[seat.state]] - sims.national
        runs = chance[:, j] < model.runs_again if seat.running == "unknown" else float(seat.running == "running")
        margin = level + expected(model, seat, lean, runs) + model.seat_sd[seat.evidence] * own[:, j]
        margins[:, j] = np.clip(margin, -MAX_MARGIN, MAX_MARGIN)
    return SeatSims(model.office, tuple(seats), margins, national, seed, experimental)


def forecasts(sims: SeatSims) -> list[SeatForecast]:
    out = []
    for seat, margins in zip(sims.seats, sims.margins.T, strict=True):
        known = seat.evidence != "none"
        low, high = np.quantile(margins, (LOW, HIGH)) if known else (None, None)
        out.append(
            SeatForecast(
                office=sims.office,
                place=seat.place,
                special=seat.special,
                mean=float(margins.mean()) if known else None,
                low=float(low) if known else None,
                high=float(high) if known else None,
                win_probability_d=float((margins > 0).mean()) if known else None,
                status="forecast" if known else "insufficient_data",
                reason=seat.reason,
            )
        )
    return out
