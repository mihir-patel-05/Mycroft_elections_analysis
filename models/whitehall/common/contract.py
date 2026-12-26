"""A run as the JSON document the TypeScript side reads.

The shapes are written in TypeScript (backend/src/features/forecast/contracts.ts) and generated into models/contracts/.
Nothing is stored or saved until it has passed them.
"""

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, fields, is_dataclass
from datetime import UTC, date, datetime
from enum import Enum
from functools import cache
from pathlib import Path
from typing import Any

import numpy as np
from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import best_match

from whitehall.common.types import Environment, Lean, NomineeEffect, Office, PollAverage, SeatForecast

CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"
CONTRACT_VERSION = "1"
PARTIES = {"D": "D", "R": "R", "O": "O", "DEM": "D", "REP": "R"}
SUM_TOLERANCE = 1e-6


class ContractError(ValueError):
    """The document doesn't have the agreed shape."""


@dataclass(frozen=True)
class RunInfo:
    id: str
    model_key: str
    model_version: str
    as_of: date
    election_day: date
    seed: int
    n_sims: int
    git_commit: str
    input_hash: str
    input_dates: Mapping[str, date | None]
    artifacts: Mapping[str, str]
    started_at: datetime


@dataclass(frozen=True)
class OfficeTotals:
    """One office added up, from the same simulations as its seats."""

    office: Office
    win_probability_d: float
    """Who ends up with the office or the chamber, ties settled. `d` and `r` add up to 1."""
    win_probability_r: float
    tie_probability: float
    """How often it was level (269-269, 50-50) before the tie was settled."""
    distribution: Mapping[int, float]
    """How often each count of Democratic electoral votes or seats came up."""
    extras: Mapping[str, Any] = field(default_factory=dict)
    """What only some offices have. The contract fixes the shape of three names:
    tipping_points {place: probability}, popular_vote_split {d_wins_vote_only, r_wins_vote_only} and
    tie_rule, the words for how a tie was settled."""


def _camel(name: str) -> str:
    return re.sub(r"_([a-z0-9])", lambda m: m[1].upper(), name)


def _camel_keys(value: Any) -> Any:
    """For free-form names. A place code has no lower case, so it stays as it is."""
    if isinstance(value, Mapping):
        return {_camel(k) if re.fullmatch(r"[a-z][a-z0-9_]*", str(k)) else k: _camel_keys(v) for k, v in value.items()}
    return [_camel_keys(v) for v in value] if isinstance(value, list | tuple) else value


def to_json(value: Any) -> Any:
    """Plain JSON values. A dataclass's fields become camelCase; the keys of a mapping are left alone."""
    match value:
        case Enum():
            return value.value
        case datetime():
            return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        case date():
            return value.isoformat()
        case np.generic() | np.ndarray():
            return value.tolist()
        case Mapping():
            return {str(k): to_json(v) for k, v in value.items()}
        case list() | tuple():
            return [to_json(v) for v in value]
        case _ if is_dataclass(value):
            return {_camel(f.name): to_json(getattr(value, f.name)) for f in fields(value)}
        case _:
            return value


def _poll_average(average: PollAverage) -> dict:
    d, r = average.matchup or (None, None)
    return to_json(average) | {"matchup": average.matchup and {"d": d, "r": r}}


def _totals(totals: OfficeTotals) -> dict:
    chances = totals.win_probability_d + totals.win_probability_r
    for what, total in (("chances", chances), ("distribution", sum(totals.distribution.values()))):
        if not abs(total - 1) < SUM_TOLERANCE:
            raise ContractError(f"{totals.office}: the {what} add up to {total}, not 1")
    distribution = [{"d": int(d), "probability": p} for d, p in sorted(totals.distribution.items())]
    return to_json(totals) | {"distribution": to_json(distribution), "extras": _camel_keys(to_json(totals.extras))}


def _forecast(seat: SeatForecast) -> dict:
    if seat.low is not None and seat.high is not None and seat.low > seat.high:
        raise ContractError(f"{seat.office} {seat.place}: the range runs from {seat.low} down to {seat.high}")
    return to_json(seat)


def to_document(
    run: RunInfo,
    *,
    leans: Sequence[Lean] = (),
    environment: Environment | None = None,
    poll_averages: Sequence[PollAverage] = (),
    forecasts: Sequence[SeatForecast] = (),
    totals: Sequence[OfficeTotals] = (),
    nominee_effects: Sequence[NomineeEffect] = (),
) -> dict:
    """The whole run as one checked document. Raises ContractError when it doesn't have the agreed shape."""
    document = {
        "contractVersion": CONTRACT_VERSION,
        "run": to_json(run) | {"seed": str(run.seed)},
        "leans": to_json(leans),
        "environment": to_json(environment),
        "pollAverages": [_poll_average(a) for a in poll_averages],
        "forecasts": [_forecast(s) for s in forecasts],
        "totals": [_totals(t) for t in totals],
        "nomineeEffects": [to_json(e) | {"party": PARTIES.get(e.party, e.party)} for e in nominee_effects],
    }
    check(document, "forecast-run")
    return document


@cache
def _validator(name: str) -> Draft202012Validator:
    schema = json.loads((CONTRACTS / f"{name}.schema.json").read_text())
    return Draft202012Validator(schema, format_checker=FormatChecker())


def check(document: Any, name: str) -> None:
    """Raises ContractError unless `document` fits models/contracts/<name>.schema.json."""
    dumps(document)
    problem = best_match(_validator(name).iter_errors(document))
    if problem is not None:
        where = ".".join(str(p) for p in problem.absolute_path) or "the document"
        raise ContractError(f"{where}: {problem.message[:300]}")


def dumps(document: Any, indent: int | None = None) -> str:
    """JSON with sorted keys, so the same document is always the same text. NaN and infinity are refused."""
    try:
        return json.dumps(document, sort_keys=True, allow_nan=False, ensure_ascii=False, indent=indent)
    except ValueError as error:
        raise ContractError(f"The document holds a number JSON has no word for: {error}") from error
