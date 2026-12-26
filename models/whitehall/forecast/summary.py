"""What the simulations say, in the numbers the site shows, and the file the browser filters.

The file is one little-endian int16 per simulation and unit: tenths of a point, all units of simulation 0 first. A lead
too small to show as a tenth is stored as one tenth, never as 0, so the file gives the same winners and electoral votes
as this summary.
"""

from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np

from whitehall.common.places import ELECTORAL_VOTES, TOTAL_ELECTORAL_VOTES, VOTES_TO_WIN
from whitehall.common.types import Office, PresidentialSims, SeatForecast
from whitehall.forecast.covariance import national_weights, weights
from whitehall.forecast.president import UNIT_VOTES

QUANTILES = (0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95)
SCALE = 10


@dataclass(frozen=True)
class PresidentialTotals:
    simulations: int
    win_probability_d: float
    """Ties included, half to each party (president.py). The two chances add up to 1."""
    win_probability_r: float
    tie_probability: float
    """269-269, before it is settled."""
    electoral_votes_d_mean: float
    electoral_votes_d_quantiles: dict[float, float]
    """The Republican's are 538 minus these, in reverse order."""
    electoral_votes_d_histogram: dict[int, int]
    """Democratic electoral votes: number of simulations. Totals that never happened are left out."""
    popular_vote_mean: float
    popular_vote_quantiles: dict[float, float]
    popular_vote_win_probability_d: float
    d_wins_popular_vote_only: float
    """The Democrat gets more votes and the Republican becomes president."""
    r_wins_popular_vote_only: float
    tipping_point: dict[str, float]
    """See `tipping_points`. Adds up to 1 minus the tie chance; units that never tip it are left out."""


def seat_forecasts(sims: PresidentialSims) -> list[SeatForecast]:
    low, high = np.quantile(sims.margins, [0.1, 0.9], axis=0)
    mean, win = sims.margins.mean(axis=0), (sims.margins > 0).mean(axis=0)
    return [
        SeatForecast(
            office=Office.PRESIDENT,
            place=unit,
            special=False,
            mean=float(mean[i]),
            low=float(low[i]),
            high=float(high[i]),
            win_probability_d=float(win[i]),
            status="forecast",
        )
        for i, unit in enumerate(sims.units)
    ]


def tipping_points(sims: PresidentialSims) -> dict[str, float]:
    """How often each unit is the one that decides it.

    In a simulation, line up the units the winner carried from the biggest lead to the smallest and add up their
    electoral votes. The unit that takes the winner to 270 is the tipping point. Maine and Nebraska count as a two-vote
    statewide unit and one-vote districts, as in the election. In a 269-269 tie nobody reaches 270, so there is none.
    """
    votes_d = sims.electoral_votes_d
    decided = votes_d != TOTAL_ELECTORAL_VOTES - votes_d
    lead = sims.margins[decided] * np.where(sims.winner_d[decided], 1, -1)[:, None]
    order = np.argsort(-lead, axis=1, kind="stable")
    at = (np.cumsum(UNIT_VOTES[order], axis=1) >= VOTES_TO_WIN).argmax(axis=1)
    counts = Counter(order[np.arange(len(order)), at].tolist())
    return {sims.units[i]: n / len(votes_d) for i, n in counts.most_common()}


def totals(sims: PresidentialSims) -> PresidentialTotals:
    votes_d, n = sims.electoral_votes_d, len(sims.national)
    values, counts = np.unique(votes_d, return_counts=True)
    more_votes_d = sims.national > 0
    win_d = float(sims.winner_d.mean())
    return PresidentialTotals(
        simulations=n,
        win_probability_d=win_d,
        win_probability_r=1 - win_d,
        tie_probability=float((votes_d * 2 == TOTAL_ELECTORAL_VOTES).mean()),
        electoral_votes_d_mean=float(votes_d.mean()),
        electoral_votes_d_quantiles={q: float(np.quantile(votes_d, q)) for q in QUANTILES},
        electoral_votes_d_histogram=dict(zip(values.tolist(), counts.tolist(), strict=True)),
        popular_vote_mean=float(sims.national.mean()),
        popular_vote_quantiles={q: float(np.quantile(sims.national, q)) for q in QUANTILES},
        popular_vote_win_probability_d=float(more_votes_d.mean()),
        d_wins_popular_vote_only=float((more_votes_d & ~sims.winner_d).mean()),
        r_wins_popular_vote_only=float(((sims.national < 0) & sims.winner_d).mean()),
        tipping_point=tipping_points(sims),
    )


def encode_sims(sims: PresidentialSims) -> bytes:
    tenths = np.rint(sims.margins * SCALE)
    tenths = np.where(tenths == 0, np.where(sims.margins > 0, 1, -1), tenths)
    return tenths.astype("<i2").tobytes()


def sims_manifest(sims: PresidentialSims, last_votes: Mapping[str, float] | None = None) -> dict:
    """What a reader needs beside the bytes. With `last_votes` it can also add up the popular vote."""
    manifest = {
        "format": "int16-le-tenths",
        "layout": "simulations x units",
        "simulations": len(sims.margins),
        "units": list(sims.units),
        "electoral_votes": [ELECTORAL_VOTES[u] for u in sims.units],
        "scale": SCALE,
        "seed": sims.seed,
        "margin": "two-party points, Democrat minus Republican; never 0",
        "tie_rule": "269-269: even-numbered simulations (from 0) go to the Democrat, odd-numbered to the Republican",
    }
    if last_votes is not None:
        manifest["popular_vote_weights"] = national_weights(weights(last_votes)).tolist()
    return manifest


def decode_sims(data: bytes, manifest: dict) -> np.ndarray:
    """(simulations, units) margins in points. `president.outcome` turns them into electoral votes and winners."""
    shape = (manifest["simulations"], len(manifest["units"]))
    return np.frombuffer(data, dtype="<i2").reshape(shape) / manifest["scale"]
