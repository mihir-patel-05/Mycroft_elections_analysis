"""Model 5 for the president: the election played many times with linked errors.

Two choices to know about:
- Fat tails. The shared errors (national, regional, demographic, and what all polls get wrong) are stretched or shrunk
  together by one random size per simulation, as in a multivariate t. The sd stays what the estimate says; very large
  misses become more likely, and they hit everywhere at once. Local errors stay normal.
- Mirrored pairs. Simulations 2k and 2k+1 use the same errors with opposite signs. Swapping the parties in the inputs
  then mirrors every output exactly: simulation 2k of one run is 2k+1 of the other.

A 269-269 tie goes to the House, which we don't model here. Even-numbered simulations give it to the Democrat and
odd-numbered ones to the Republican: a fair coin that a party swap mirrors, and one the browser can apply too.
"""

from collections.abc import Iterable, Mapping

import numpy as np

from whitehall.common.places import ELECTORAL_VOTES, TOTAL_ELECTORAL_VOTES, UNITS, state_of
from whitehall.common.types import Environment, Lean, PollAverage, PresidentialSims
from whitehall.forecast.combine import Estimate, combine

METHOD = "president-sim-v1"
TAIL_DF = 5
"""Degrees of freedom of the shared errors. A judgement: nine national swings can't tell 5 from 10."""
MAX_MARGIN = 99.9
"""A two-party margin can't pass 100; only DC gets near."""
UNIT_VOTES = np.array([ELECTORAL_VOTES[u] for u in UNITS])


def outcome(margins: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(the Democrat's electoral votes, whether the Democrat wins) in each simulation. One rule for every reader."""
    votes_d = (margins > 0) @ UNIT_VOTES
    votes_r = TOTAL_ELECTORAL_VOTES - votes_d
    tie_to_d = np.arange(len(margins)) % 2 == 0
    return votes_d, (votes_d > votes_r) | ((votes_d == votes_r) & tie_to_d)


def _per_unit(values: Mapping[str, float] | None) -> np.ndarray:
    """A unit left out gets no change, except that a district follows its state."""
    values = values or {}
    if unknown := set(values) - set(UNITS):
        raise ValueError(f"Unknown places {sorted(unknown)}")
    return np.array([values.get(u, values.get(state_of(u), 0.0)) for u in UNITS], dtype=float)


def _root(cov: np.ndarray) -> np.ndarray:
    """L with L @ L.T = cov, also when cov is singular (no uncertainty at all, for one)."""
    values, vectors = np.linalg.eigh((cov + cov.T) / 2)
    return vectors * np.sqrt(np.clip(values, 0, None))


def draw(
    estimate: Estimate,
    *,
    seed: int,
    n_sims: int = 10_000,
    shift: Mapping[str, float] | None = None,
    extra_sd: Mapping[str, float] | None = None,
) -> PresidentialSims:
    if n_sims < 2 or n_sims % 2:
        raise ValueError("n_sims must be even: simulations come in mirrored pairs")
    rng = np.random.default_rng(seed)
    pairs = n_sims // 2
    size = np.sqrt((TAIL_DF - 2) / rng.chisquare(TAIL_DF, (pairs, 1)))
    error = size * (rng.standard_normal((pairs, len(UNITS))) @ _root(estimate.shared).T)
    error += rng.standard_normal((pairs, len(UNITS))) @ _root(estimate.local).T
    # Doubt about a nominee is about one person, so it is one draw for all places.
    error += rng.standard_normal((pairs, 1)) * _per_unit(extra_sd)

    mean = estimate.mean + _per_unit(shift)
    margins = np.empty((n_sims, len(UNITS)))
    national = np.empty(n_sims)
    for start, sign in ((0, 1), (1, -1)):
        half = np.clip(mean + sign * error, -MAX_MARGIN, MAX_MARGIN)
        half[half == 0] = sign * 1e-9  # an exact tie in a place, settled like a tie for the presidency
        margins[start::2] = half
        national[start::2] = half @ estimate.national_weights
    votes_d, winner_d = outcome(margins)
    return PresidentialSims(UNITS, margins, national, seed, winner_d, votes_d)


def simulate(
    leans: Mapping[str, Lean],
    environment: Environment,
    polls: Iterable[PollAverage],
    *,
    seed: int,
    n_sims: int = 10_000,
    days_left: int,
    last_votes: Mapping[str, float],
    shift: Mapping[str, float] | None = None,
    extra_sd: Mapping[str, float] | None = None,
) -> PresidentialSims:
    """`shift` and `extra_sd` are for a nominee matchup: points added to a unit's margin, and the doubt about them."""
    estimate = combine(leans, environment, polls, days_left=days_left, last_votes=last_votes)
    return draw(estimate, seed=seed, n_sims=n_sims, shift=shift, extra_sd=extra_sd)
