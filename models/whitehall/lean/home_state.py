"""How much better a presidential nominee does in their home state: one formula for every candidate and both parties.

The effect is smaller in larger states. Two sources say so, and it also scored best on the tuning years (tune.py):
- Lewis-Beck and Rice (1983), "Localism in Presidential Elections", doi 10.2307/2110984 (abstract read): the size of the
  advantage depends "especially on the size of the state population".
- Hummel and Rothschild (2013), "Fundamental Models for Forecasting Elections", working paper,
  https://aeaweb.org/conference/2013/retrieve.php?pdfid=88: about 5 points of vote share (10 of margin) in states under
  ten million people, and none that could be measured in larger ones.
The curve is ours. It was fixed before scoring and has nothing in it to tune.
"""

from enum import StrEnum

import numpy as np
import polars as pl

from whitehall.common.places import STATES
from whitehall.lean.history import History, read_history

AVERAGE_SIZE = 1 / len(STATES)
PRIOR_SD = 5.0
"""SHRUNK starts from "no effect, give or take 5 points" and lets the elections argue it upward."""


class HomeEffect(StrEnum):
    """The forms compared in tune.py. They were fixed before any of them was scored."""

    NONE = "none"
    FLAT = "flat"
    SIZE = "size"
    """Smaller in larger states: the full effect in a tiny state, half of it in one of average size."""
    SHRUNK = "shrunk"
    """FLAT, pulled toward 0 by its own standard error."""


def home_state_effects(
    results: pl.DataFrame, before_year: int, form: HomeEffect = HomeEffect.SIZE
) -> dict[str, tuple[float, float]]:
    """{state: (effect, standard error)} in margin points, from elections before `before_year`.

    Positive helps the candidate. Every state has a number, whether or not a nominee ever came from it.
    """
    effects, errors = effects_from(read_history(results, before_year), form)
    return {s: (float(e), float(sd)) for s, e, sd in zip(STATES, effects, errors, strict=True)}


def home_state_effect(
    results: pl.DataFrame, before_year: int, form: HomeEffect = HomeEffect.SIZE
) -> tuple[float, float]:
    """One number: the average over the home states nominees have come from. Prefer `home_state_effects`."""
    history = read_history(results, before_year)
    effects, errors = effects_from(history, form)
    times = (history.home != 0).sum(axis=0)
    return float(times @ effects / times.sum()), float(times @ errors / times.sum())


def can_measure(history: History) -> bool:
    """Whether any home state has changed hands yet."""
    return bool(np.diff(history.home, axis=0).any())


def effects_from(history: History, form: HomeEffect) -> tuple[np.ndarray, np.ndarray]:
    """(effect, standard error) for each state.

    Compares each state with itself one election earlier. It should move by +effect when a nominee arrives and by
    -effect when one leaves. A nominee who runs twice changes nothing the second time, so that isn't counted as evidence
    of no effect.
    """
    shape = np.ones(len(STATES))
    if form is HomeEffect.NONE:
        return 0 * shape, 0 * shape
    if not can_measure(history):
        raise ValueError("No home state changed hands in these elections, so the effect can't be measured")
    if form is HomeEffect.SIZE:
        shape = AVERAGE_SIZE / (AVERAGE_SIZE + history.size[-1])
    arrived = np.diff(history.home, axis=0) * shape
    moved = np.diff(history.relative, axis=0)
    weight = float((arrived**2).sum())
    effect = float((arrived * moved).sum()) / weight
    left_over = moved - effect * arrived
    # A state's arrival and departure share one odd year, so its errors are added up before squaring. With only a few
    # home states that can come out too small; the plain standard error is the floor.
    by_state = float(((arrived * left_over).sum(axis=0) ** 2).sum()) ** 0.5 / weight
    plain = float((left_over**2).mean() / weight) ** 0.5
    error = max(by_state, plain)
    if form is HomeEffect.SHRUNK:
        kept = PRIOR_SD**2 / (PRIOR_SD**2 + error**2)
        effect, error = kept * effect, kept**0.5 * error
    return effect * shape, error * shape
