"""Model 4. Lean, environment and polls put together, for all 56 units at once.

Before any poll, a unit's margin is the national environment plus its lean, and its error has a national part and a
relative part (covariance.py). Each poll average is then an observation: of one unit, or of the nation's vote-weighted
margin for "US". Everything is Gaussian, so the update is exact, and polls in Wisconsin move Michigan too.

A poll average is off by more than its own sd, in ways averaging can't cure. We hold no old polls, so none of these
sizes has been tested by us. They are UNTESTED STARTING POINTS from published work:

NATIONAL_BIAS_SD, 2.5 points of margin. Every poll misses the same way.
    The Economist's 2020 model used 1.3 points of vote share, 2.6 of margin (polling_bias_scale, Heidemanns, Gelman and
    Morris 2020, github.com/TheEconomist/us-potus-model). AAPOR's 2016 report gives 1.8 to 2.9 points as the average
    absolute error of single final national polls in 2004 to 2012, and 2.7 since 1992.
STATE_BIAS_SD, 2.5 points of margin. What state polls get wrong beyond that, alike in similar states.
    With the national part this makes 3.5. Shirani-Mehr, Rothschild, Goel and Gelman (JASA 2018) put the average
    absolute bias of state presidential polls, 1998 to 2014, near 1.2 points of share, an sd of about 3.0 of margin.
    We go a little wider because that rests on four elections.
NATIONAL_DRIFT, 0.33 points squared a day. Opinion moves between a poll and the election.
    The Economist's walk is 5 points of share over 300 days (random_walk_scale): (2 * 5)**2 / 300. Jennings and Wlezien
    (Nature Human Behaviour 2018, 45 countries) find polls missing a party's share by under 2 points on the eve, about 3
    at 50 days and about 4 at 150 to 200, a similar pace. Growth stops at 300 days, the span the figure was made for.
STATE_DRIFT, 0.39 of that. States also move against the nation. 0.39 is our own: how much relative margins swung between
    elections up to 2012, vote-weighted, compared with the national margin, in points squared.

How far a pollster sits from the others is already in the average's own sd (polls/average.py), also for a lone one.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass

import numpy as np
import polars as pl

from whitehall.common.places import SPLIT_DISTRICTS, UNITS
from whitehall.common.types import Environment, Lean, Office, PollAverage, PollStatus
from whitehall.forecast.covariance import national_weights, relative_parts, weights
from whitehall.lean.districts import load_districts

METHOD = "combine-v1"
NATIONAL = "US"

NATIONAL_BIAS_SD = 2.5
STATE_BIAS_SD = 2.5
NATIONAL_DRIFT = (2 * 5) ** 2 / 300
STATE_DRIFT = 0.39 * NATIONAL_DRIFT
DRIFT_DAYS = 300


@dataclass(frozen=True)
class Estimate:
    """The joint estimate for all units. `shared + local` is the covariance; the simulation gives only the shared part
    fat tails."""

    units: tuple[str, ...]
    mean: np.ndarray
    shared: np.ndarray
    local: np.ndarray
    prior_mean: np.ndarray
    prior_cov: np.ndarray
    national_weights: np.ndarray
    """(units,) The national margin is this times the margins. Districts have 0."""
    polls_used: tuple[str, ...]

    @property
    def cov(self) -> np.ndarray:
        return self.shared + self.local

    @property
    def sd(self) -> np.ndarray:
        return np.sqrt(np.clip(np.diag(self.cov), 0, None))

    @property
    def national_mean(self) -> float:
        return float(self.national_weights @ self.mean)

    @property
    def national_sd(self) -> float:
        return float(np.sqrt(self.national_weights @ self.cov @ self.national_weights))


def votes_before(results: pl.DataFrame, target_year: int) -> dict[str, float]:
    """Two-party votes by place in the last presidential election before `target_year`, with Maine's and Nebraska's
    districts from their own table: the results files hold states only."""
    past = results.filter(pl.col("office") == "PRESIDENT", pl.col("year") < target_year, pl.col("contested"))
    last = past.filter(pl.col("year") == pl.col("year").max())
    districts = load_districts().filter(pl.col("year") == last["year"].max()).rename({"district": "place"})
    columns = ("place", "votes_d", "votes_r")
    return {p: float(d + r) for table in (districts, last) for p, d, r in table.select(columns).iter_rows()}


def shared_poll_sds(days_left: int) -> tuple[float, float]:
    """(national, state) error that all poll averages share, one sd in points, `days_left` days out."""
    if days_left < 0:
        raise ValueError("days_left is negative: the election is over")
    days = min(days_left, DRIFT_DAYS)
    return (
        float(np.sqrt(NATIONAL_BIAS_SD**2 + NATIONAL_DRIFT * days)),
        float(np.sqrt(STATE_BIAS_SD**2 + STATE_DRIFT * days)),
    )


def usable_polls(polls: Iterable[PollAverage]) -> list[PollAverage]:
    """Presidential averages with a number. NONE and STALE say nothing, so they are left out, not read as a tie."""
    usable = [p for p in polls if p.office == Office.PRESIDENT and p.status in (PollStatus.AVERAGE, PollStatus.TOO_FEW)]
    places = [p.place for p in usable]
    if len(set(places)) < len(places):
        raise ValueError("More than one average for a place: choose one matchup before combining")
    for p in usable:
        if p.margin is None or p.sd is None:
            raise ValueError(f"The {p.place} average has no margin or no sd")
        if p.place != NATIONAL and p.place not in UNITS:
            raise ValueError(f"Unknown place {p.place}")
    return sorted(usable, key=lambda p: p.place)


def prior_mean(leans: Mapping[str, Lean], environment: Environment, w: np.ndarray) -> np.ndarray:
    """Environment plus lean, recentred so the states average to the environment's national margin, and each state's
    districts to the state."""
    if missing := [u for u in UNITS if u not in leans]:
        raise ValueError(f"No lean for {missing}")
    lean = np.array([leans[u].lean for u in UNITS])
    mean = environment.margin + (lean - national_weights(w) @ lean)
    for state, districts in SPLIT_DISTRICTS.items():
        at = [UNITS.index(d) for d in districts]
        mean[at] += mean[UNITS.index(state)] - w[at] @ mean[at]
    return mean


def combine(
    leans: Mapping[str, Lean],
    environment: Environment,
    polls: Iterable[PollAverage],
    *,
    days_left: int,
    last_votes: Mapping[str, float],
) -> Estimate:
    national_sd, state_sd = shared_poll_sds(days_left)
    w = weights(last_votes)
    nation = national_weights(w)
    mean = prior_mean(leans, environment, w)
    everywhere = np.ones((len(UNITS), len(UNITS)))
    shared, local = relative_parts(np.array([leans[u].sd for u in UNITS]), w)
    shared = shared + environment.sd**2 * everywhere
    prior_cov = shared + local

    used = usable_polls(polls)
    if used:
        h = np.array([nation if p.place == NATIONAL else np.eye(len(UNITS))[UNITS.index(p.place)] for p in used])
        bias_shared, bias_local = relative_parts(np.full(len(UNITS), state_sd), w)
        bias_shared = bias_shared + national_sd**2 * everywhere
        own = np.array([p.sd**2 for p in used])
        poll_shared = h @ bias_shared @ h.T
        poll_local = h @ bias_local @ h.T + np.diag(own)

        gain = np.linalg.solve(h @ prior_cov @ h.T + poll_shared + poll_local, h @ prior_cov).T
        updated = mean + gain @ (np.array([p.margin for p in used]) - h @ mean)
        # What is left of each error after the update. Written this way, shared and local stay apart and add up exactly.
        keep = np.eye(len(UNITS)) - gain @ h
        shared = keep @ shared @ keep.T + gain @ poll_shared @ gain.T
        local = keep @ local @ keep.T + gain @ poll_local @ gain.T
    else:
        updated = mean

    return Estimate(UNITS, updated, shared, local, mean, prior_cov, nation, tuple(p.place for p in used))
