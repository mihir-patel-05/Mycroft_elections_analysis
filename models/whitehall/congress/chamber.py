"""Who controls a chamber, counted from the seats' simulations."""

from dataclasses import dataclass

import numpy as np

from whitehall.common.types import Office
from whitehall.congress.model import HIGH, LOW, SeatSims


@dataclass(frozen=True)
class ChamberTotals:
    office: Office
    status: str
    """ "forecast", or "not_available" with every number None."""
    reason: str | None
    experimental: bool
    seats_forecast: int
    seats_missing: int
    control_probability_d: float | None = None
    control_probability_r: float | None = None
    tie_probability: float | None = None
    """An even split, before it is settled."""
    mean_d: float | None = None
    low_d: float | None = None
    high_d: float | None = None
    distribution: dict[int, float] | None = None
    """Democratic seats: how often. The Republican's are the chamber's size minus these."""
    seats_d: np.ndarray | None = None
    """(simulations,) Democratic seats in each."""


def count(sims: SeatSims, not_up: dict[str, int], tie_to_d: np.ndarray | None = None) -> ChamberTotals:
    """A chamber's totals. One seat without a forecast makes the total unknown, so then there isn't one."""
    known = ~np.isnan(sims.margins).any(axis=0)
    missing = int((~known).sum())
    here = (int(known.sum()), missing)
    if missing:
        reason = f"{missing} of {len(known)} seats can't be forecast yet, so the chamber can't be added up."
        return ChamberTotals(sims.office, "not_available", reason, sims.experimental, *here)
    size = len(known) + sum(not_up.values())
    seats_d = not_up["D"] + (sims.margins > 0).sum(axis=1)
    tied = seats_d * 2 == size
    if tie_to_d is None and tied.any():
        raise ValueError("An even split needs a rule")
    controls = seats_d * 2 > size
    if tie_to_d is not None:
        controls |= tied & tie_to_d
    values, counts = np.unique(seats_d, return_counts=True)
    low, high = np.quantile(seats_d, (LOW, HIGH))
    chance = float(controls.mean())
    return ChamberTotals(
        sims.office, "forecast", None, sims.experimental, *here,
        control_probability_d=chance,
        control_probability_r=1 - chance,
        tie_probability=float(tied.mean()),
        mean_d=float(seats_d.mean()),
        low_d=float(low),
        high_d=float(high),
        distribution={int(v): float(c) / len(seats_d) for v, c in zip(values, counts, strict=True)},
        seats_d=seats_d,
    )  # fmt: skip
