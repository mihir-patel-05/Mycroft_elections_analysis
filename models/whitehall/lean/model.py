"""Model 1, the lean: how far each place votes from the nation."""

from dataclasses import dataclass

import numpy as np
import polars as pl

from whitehall.common.places import DISTRICTS, STATES, UNITS, state_of
from whitehall.common.types import Lean
from whitehall.lean.districts import average_offset, load_districts, offsets_by_year
from whitehall.lean.history import History, read_history
from whitehall.lean.home_state import HomeEffect, can_measure, effects_from

METHOD = "lean-v1"


@dataclass(frozen=True)
class LeanSettings:
    """Chosen by `python -m whitehall.lean.tune`, which predicts 1984 to 2012 from earlier elections only."""

    elections: int
    """How many past elections the average uses."""
    decay: float
    """Each earlier election counts this much of the one after it."""
    home_effect: HomeEffect
    """The home-state effect taken out of past margins, so it isn't mistaken for the state's own lean."""
    error_elections: int
    """The error is measured on this many of the latest elections."""
    error_prior: float
    """The all-state error counts as this many elections when it is blended with a state's own."""
    offset_error: float
    """How far a district's gap to its state moves from its average, points."""
    offset_unknown: float
    """The usual size of that gap, points: the error when we hold no results for the district."""


# Each score is the typical miss (root mean square, points) over 1984 to 2012; "same as last election" scores 6.96.
DEFAULT = LeanSettings(
    elections=2,  # 6.81. Using only the last election gives 6.84; a third changes nothing (6.80).
    decay=0.1,  # The best tried. More weight on older elections is worse: 6.91 at one third, 7.04 at one half.
    home_effect=HomeEffect.SIZE,  # 6.81, against 6.87 for one size everywhere and 6.94 for none. See home_state.py.
    error_elections=4,  # States swing less than they did in the 1980s; all elections gives a worse fit.
    error_prior=4.0,  # Beats one error size for every state; within 0.003 of the best tried and steadier.
    offset_error=2.8,  # Five districts, 1980 to 2012.
    offset_unknown=9.6,  # The same districts and years.
)


def presidential_leans(
    results: pl.DataFrame,
    target_year: int,
    *,
    districts: pl.DataFrame | None = None,
    settings: LeanSettings = DEFAULT,
) -> dict[str, Lean]:
    """The lean of all 56 places, from elections before `target_year` only.

    `districts` is data/presidential_districts.csv unless given. To swap the parties, swap both tables.
    """
    history = read_history(results, target_year)
    if len(history.years) < 2:
        raise ValueError(f"The lean needs two presidential elections before {target_year}, to have one to check it on")
    used = history.years[-settings.elections :]
    leans = {
        state: Lean(state, float(lean), float(sd), used, METHOD)
        for state, lean, sd in zip(STATES, state_leans(history, settings), state_sds(history, settings), strict=True)
    }
    offsets = offsets_by_year(load_districts() if districts is None else districts, target_year)
    for place in DISTRICTS:
        leans[place] = _district_lean(place, leans[state_of(place)], offsets.get(place, {}), settings)
    return {place: leans[place] for place in UNITS}


def state_leans(history: History, settings: LeanSettings) -> np.ndarray:
    """The lean expected in the election after `history`, by state."""
    effects, _ = _home_effects(history, settings)
    return _recent_average(history.relative - effects * history.home, settings)


def _recent_average(values: np.ndarray, settings: LeanSettings) -> np.ndarray:
    recent = values[-settings.elections :]
    weights = settings.decay ** np.arange(len(recent), dtype=float)[::-1]
    return weights @ recent / weights.sum()


def _home_effects(history: History, settings: LeanSettings) -> tuple[np.ndarray, np.ndarray]:
    # The effect can only be measured once a home state has changed hands. Before that, margins stay as they are.
    return effects_from(history, settings.home_effect if can_measure(history) else HomeEffect.NONE)


def lean_errors(history: History, settings: LeanSettings) -> np.ndarray:
    """What happened minus the lean, for every election with one before it. Each lean saw only earlier elections."""
    return np.array(
        [
            actual - state_leans(history.before(year), settings)
            for year, actual in zip(history.years[1:], history.relative[1:], strict=True)
        ]
    )


def state_sds(history: History, settings: LeanSettings) -> np.ndarray:
    """The error to expect next time: the recent all-state error blended with the state's own.

    Where a home-state effect was taken out, not knowing that effect exactly makes the lean less sure too.
    """
    squared = lean_errors(history, settings)[-settings.error_elections :] ** 2
    prior = settings.error_prior
    miss = np.sqrt((prior * squared.mean() + squared.sum(axis=0)) / (prior + len(squared)))
    _, effect_errors = _home_effects(history, settings)
    return np.hypot(miss, _recent_average(history.home, settings) * effect_errors)


def _district_lean(place: str, state: Lean, by_year: dict[int, float], settings: LeanSettings) -> Lean:
    """The state's lean plus the district's usual gap to its state. The fewer elections we hold, the wider."""
    offset = average_offset(by_year, settings.elections, settings.decay)
    if offset is None:
        sd = float(np.hypot(state.sd, settings.offset_unknown))
        note = f"No results by district before this election, so this is {state.place}'s own lean with a wide range."
        return Lean(place, state.lean, sd, state.elections, METHOD, note)
    sd = float(np.hypot(state.sd, settings.offset_error * (1 + 1 / len(by_year)) ** 0.5))
    note = f"{state.place}'s lean plus the district's gap to it, from {len(by_year)} elections. Some used older lines."
    return Lean(place, state.lean + offset.mean, sd, offset.elections, METHOD, note)
