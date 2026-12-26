"""Model 7. Which input changed the forecast between two runs.

Swapping one input at a time gives an answer that depends on the order. The Shapley value averages over every order, so
no input is favoured and the parts add up to the whole change. Both runs use the same seed, so luck cancels out.

An environment's range narrows as the election nears, and that is counted under "environment", not "time": the
environment arrives as one input.
"""

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, replace
from itertools import combinations
from math import comb

from whitehall.common.places import UNITS
from whitehall.common.types import Environment, Lean, PollAverage
from whitehall.forecast.combine import NATIONAL, Estimate, combine
from whitehall.forecast.president import draw

METHOD = "why-it-moved-v1"
FACTORS = ("lean", "environment", "state_polls", "national_polls", "time")


@dataclass(frozen=True)
class RunInputs:
    leans: Mapping[str, Lean]
    environment: Environment
    state_polls: tuple[PollAverage, ...]
    national_polls: tuple[PollAverage, ...]
    days_left: int
    last_votes: Mapping[str, float]
    """Goes with the lean: both are past results."""

    @classmethod
    def of(
        cls,
        leans: Mapping[str, Lean],
        environment: Environment,
        polls: Iterable[PollAverage],
        *,
        days_left: int,
        last_votes: Mapping[str, float],
    ) -> "RunInputs":
        polls = tuple(polls)
        return cls(
            leans,
            environment,
            tuple(p for p in polls if p.place != NATIONAL),
            tuple(p for p in polls if p.place == NATIONAL),
            days_left,
            last_votes,
        )

    def with_from(self, other: "RunInputs", factors: Iterable[str]) -> "RunInputs":
        fields = {"lean": ("leans", "last_votes"), "time": ("days_left",)}
        names = [name for f in factors for name in fields.get(f, (f,))]
        return replace(self, **{name: getattr(other, name) for name in names})

    def estimate(self) -> Estimate:
        polls = self.state_polls + self.national_polls
        return combine(self.leans, self.environment, polls, days_left=self.days_left, last_votes=self.last_votes)


@dataclass(frozen=True)
class WhyItMoved:
    metric: str
    before: float
    after: float
    parts: dict[str, float]
    """One number per entry of FACTORS, in the metric's own units: points, or a chance from 0 to 1."""


Metric = Callable[[Estimate], float]


def metric_function(metric: str, *, seed: int, n_sims: int) -> Metric:
    """ "margin:PA", "margin:US": points, calculated exactly. "win:PA", "win:president": a chance, from simulations."""
    kind, _, place = metric.partition(":")
    if kind == "margin" and place == NATIONAL:
        return lambda e: e.national_mean
    if kind == "margin" and place in UNITS:
        return lambda e: float(e.mean[UNITS.index(place)])
    if kind == "win" and place == "president":
        return lambda e: float(draw(e, seed=seed, n_sims=n_sims).winner_d.mean())
    if kind == "win" and place in UNITS:
        return lambda e: float((draw(e, seed=seed, n_sims=n_sims).margins[:, UNITS.index(place)] > 0).mean())
    raise ValueError(f"Unknown metric {metric!r}")


def why_it_moved(
    before: RunInputs, after: RunInputs, metric: str, *, seed: int = 0, n_sims: int = 10_000
) -> WhyItMoved:
    """Pass the runs' own seed to explain the published win chance; margins need none."""
    measure = metric_function(metric, seed=seed, n_sims=n_sims)
    changed = [f for f in FACTORS if before.with_from(after, [f]) != before]
    value = {
        frozenset(subset): measure(before.with_from(after, subset).estimate())
        for k in range(len(changed) + 1)
        for subset in combinations(changed, k)
    }
    parts = dict.fromkeys(FACTORS, 0.0)
    for factor in changed:
        others = [f for f in changed if f != factor]
        for k in range(len(others) + 1):
            weight = 1 / (len(changed) * comb(len(others), k))
            for subset in combinations(others, k):
                without = frozenset(subset)
                parts[factor] += weight * (value[without | {factor}] - value[without])
    return WhyItMoved(metric, value[frozenset()], value[frozenset(changed)], parts)
