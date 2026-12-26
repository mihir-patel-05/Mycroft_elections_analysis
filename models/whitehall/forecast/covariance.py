"""How the places miss together.

A unit's margin is the national margin plus its own relative margin. The error of the relative margins has three parts:
- regional: states of one census division miss together
- demographic: states with similar voters miss together
- local: one state is just off

Raw errors e are turned into relative ones by taking out their vote-weighted average, so relative errors always add up
to zero nationally and the national margin keeps a single meaning. A district is its state plus a contrast that averages
to zero over the state's districts, so Maine and its two districts can't drift apart (see TURNOUT_SD).

The sizes come from how relative margins swung between elections up to 2012, the tuning years. `fit_structure`
reproduces them. Demographics are today's, used for old elections too: they say who is similar, not how anyone voted.
"""

import csv
from collections.abc import Mapping
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import numpy as np
import polars as pl
from scipy.optimize import minimize

from whitehall.common.places import DISTRICTS, DIVISION_OF, SPLIT_DISTRICTS, STATES, UNITS, state_of
from whitehall.common.results import national_margins

DEMOGRAPHICS = Path(__file__).resolve().parents[2] / "data" / "state_demographics.csv"
LAST_TUNING_YEAR = 2012
TURNOUT_SD = 0.25
"""Points. A state's margin is its districts' average at the last election's turnout; turnout shifts a little, so each
district gets this much error of its own. It is also what keeps the matrix positive definite. A judgement, not a fit."""
MIN_DISTRICT_SHARE = 0.25
"""A district's contrast with its state is never surer than this share of the district's own error."""

N_STATES = len(STATES)


@dataclass(frozen=True)
class Structure:
    """Shares of a state's raw error variance (they add up to 1), and how fast similarity fades with distance."""

    regional: float
    demographic: float
    local: float
    length: float
    """In standard deviations of a typical demographic measure."""


@cache
def demographics() -> np.ndarray:
    """(56 units, 6 measures), standardized over the states and DC."""
    with DEMOGRAPHICS.open() as f:
        rows = {r["place"]: [float(v) for k, v in r.items() if k != "place"] for r in csv.DictReader(f)}
    x = np.array([rows[u] for u in UNITS])
    return (x - x[:N_STATES].mean(axis=0)) / x[:N_STATES].std(axis=0)


def _region_and_likeness(length: float) -> tuple[np.ndarray, np.ndarray]:
    division = np.array([DIVISION_OF[state_of(u)] for u in UNITS])
    x = demographics()
    distance2 = ((x[:, None, :] - x[None, :, :]) ** 2).mean(axis=2)
    return (division[:, None] == division[None, :]).astype(float), np.exp(-distance2 / (2 * length**2))


def weights(last_votes: Mapping[str, float]) -> np.ndarray:
    """(56,) Each state's share of the nation's two-party vote; then each district's share of its state's.

    Districts not in `last_votes` count equally: they hold the same number of people.
    """
    if missing := [s for s in STATES if not last_votes.get(s)]:
        raise ValueError(f"No votes for {missing}")
    states = np.array([last_votes[s] for s in STATES], dtype=float)
    shares = []
    for districts in SPLIT_DISTRICTS.values():
        known = all(last_votes.get(d) for d in districts)
        votes = np.array([last_votes[d] if known else 1.0 for d in districts], dtype=float)
        shares.extend(votes / votes.sum())
    return np.concatenate([states / states.sum(), shares])


def national_weights(w: np.ndarray) -> np.ndarray:
    """(56,) The same, with 0 for the districts, whose votes are already in their states."""
    return np.concatenate([w[:N_STATES], np.zeros(len(DISTRICTS))])


def _district_blocks():
    start = N_STATES
    for state, districts in SPLIT_DISTRICTS.items():
        yield STATES.index(state), slice(start, start + len(districts))
        start += len(districts)


def relative_parts(sd: np.ndarray, w: np.ndarray, structure: Structure | None = None) -> tuple[np.ndarray, np.ndarray]:
    """(shared, local) covariances of the 56 relative margins, whose sum has `sd` on its diagonal.

    Exact for the states. For the districts of one state only their vote-weighted average variance can be matched,
    because their contrasts add up to zero.
    """
    structure = structure or STRUCTURE
    region, likeness = _region_and_likeness(structure.length)
    shared = structure.regional * region + structure.demographic * likeness
    local = structure.local * np.eye(len(UNITS))
    raw = shared + local
    s, ws = slice(0, N_STATES), w[:N_STATES]

    def relative_map(scale: np.ndarray) -> np.ndarray:
        return np.diag(scale) - np.outer(np.ones(N_STATES), ws * scale)

    # Taking out the national average shrinks big states' errors, so scale up until each state has its asked-for sd.
    scale = sd[s].astype(float).copy()
    for _ in range(200):
        m = relative_map(scale)
        got = np.sqrt(np.einsum("ij,jk,ik->i", m, raw[s, s], m))
        ratio = np.divide(sd[s], got, out=np.ones(N_STATES), where=(got > 0) & (sd[s] > 0))
        scale *= ratio
        if np.abs(ratio - 1).max() < 1e-12:
            break

    full = np.zeros((len(UNITS), len(UNITS)))
    full[s, s] = relative_map(scale)
    turnout = np.zeros(len(UNITS))
    for state, block in _district_blocks():
        share = w[block]
        contrast = np.eye(len(share)) - np.outer(np.ones(len(share)), share)
        size = share @ np.diag(contrast @ raw[block, block] @ contrast.T)
        turnout[block] = np.minimum(TURNOUT_SD, 0.1 * sd[block])
        target = share @ (sd[block] ** 2 - turnout[block] ** 2) - sd[state] ** 2
        floor = share @ (MIN_DISTRICT_SHARE * sd[block]) ** 2
        full[block, s] = full[state, s]
        full[block, block] = contrast * np.sqrt(max(target, floor) / size)
    return full @ shared @ full.T, full @ local @ full.T + np.diag(turnout**2)


def correlation(cov: np.ndarray, a: str, b: str) -> float:
    i, j = UNITS.index(a), UNITS.index(b)
    return float(cov[i, j] / np.sqrt(cov[i, i] * cov[j, j]))


def swings(results: pl.DataFrame, last_year: int = LAST_TUNING_YEAR) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Per election after the first, up to `last_year`: the relative swing by state, each state's share of the vote, and
    the national swing. Later elections are dropped before anything is computed."""
    past = results.filter(
        pl.col("office") == "PRESIDENT", pl.col("year") <= last_year, pl.col("place").is_in(list(STATES))
    )
    national = national_margins(past)
    years = sorted(national)
    margins = past.pivot(on="year", index="place", values="margin").sort("place")
    votes = past.with_columns(v=pl.col("votes_d") + pl.col("votes_r")).pivot(on="year", index="place", values="v")
    m = margins.select([str(y) for y in years]).to_numpy().T
    v = votes.sort("place").select([str(y) for y in years]).to_numpy().T.astype(float)
    nat = np.array([national[y] for y in years])
    share = (v / v.sum(axis=1, keepdims=True))[1:]
    relative = np.diff(m - nat[:, None], axis=0)
    # Turnout shifted between the two elections, so recentre on the later one: the fit needs an exact zero average.
    return relative - (share * relative).sum(axis=1, keepdims=True), share, np.diff(nat)


def fit_structure(results: pl.DataFrame, last_year: int = LAST_TUNING_YEAR) -> tuple[Structure, float]:
    """Maximum likelihood on the relative swings, and the raw size of a swing (one sd, points)."""
    relative, share, _ = swings(results, last_year)
    region = _region_and_likeness(1.0)[0][:N_STATES, :N_STATES]

    def unpack(p: np.ndarray) -> tuple[Structure, float]:
        variances = np.exp(p[:3])
        return Structure(*(variances / variances.sum()), length=float(np.exp(p[3]))), float(np.sqrt(variances.sum()))

    def loss(p: np.ndarray) -> float:
        st, size = unpack(p)
        likeness = _region_and_likeness(st.length)[1][:N_STATES, :N_STATES]
        raw = size**2 * (st.regional * region + st.demographic * likeness + st.local * np.eye(N_STATES))
        total = 0.0
        for y, ws in zip(relative, share, strict=True):
            # The swings add up to zero nationally, so one state is implied by the rest and is left out.
            m = (np.eye(N_STATES) - np.outer(np.ones(N_STATES), ws))[1:]
            cov = m @ raw @ m.T
            total += np.linalg.slogdet(cov)[1] + y[1:] @ np.linalg.solve(cov, y[1:])
        return total / 2

    bounds = [(-4.0, 6.0)] * 3 + [(np.log(0.25), np.log(4.0))]
    starts = [(2.0, 2.0, 2.0, 0.0), (1.0, 3.0, 2.0, -0.7), (3.0, 1.0, 2.0, 0.7)]
    best = min((minimize(loss, x0, bounds=bounds, method="L-BFGS-B") for x0 in starts), key=lambda r: r.fun)
    return unpack(best.x)


STRUCTURE = Structure(regional=0.15, demographic=0.53, local=0.32, length=1.0)
"""`fit_structure` on 1976 to 2012, rounded. Starting from 1980 or 1988 instead moves no share by more
than 0.03."""
