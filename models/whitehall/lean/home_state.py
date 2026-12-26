"""How much better a presidential nominee does in their home state: one number for every candidate and both parties."""

import numpy as np
import polars as pl

from whitehall.lean.history import History, read_history


def home_state_effect(results: pl.DataFrame, before_year: int) -> tuple[float, float]:
    """(effect, standard error) in margin points, from elections before `before_year`. Positive helps the candidate."""
    return effect_from(read_history(results, before_year))


def effect_from(history: History) -> tuple[float, float]:
    """Compare each state with itself one election earlier.

    A state should move by +effect when a nominee arrives and by -effect when one leaves. A nominee who runs twice
    changes nothing the second time, so that state isn't counted as evidence of no effect.
    """
    arrived = np.diff(history.home, axis=0)
    moved = np.diff(history.relative, axis=0)
    weight = float((arrived**2).sum())
    if weight == 0:
        raise ValueError("No home state changed hands in these elections, so the effect can't be measured")
    effect = float((arrived * moved).sum()) / weight
    left_over = moved - effect * arrived
    # A state's arrival and departure share one odd year, so its errors are added up before squaring. With only a few
    # home states that can come out too small; the plain standard error is the floor.
    by_state = float(((arrived * left_over).sum(axis=0) ** 2).sum()) ** 0.5 / weight
    plain = float((left_over**2).mean() / weight) ** 0.5
    return effect, max(by_state, plain)
