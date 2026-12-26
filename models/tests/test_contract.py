"""The document Python writes fits the shapes TypeScript reads. backend/src/features/forecast/contracts.test.ts checks
the other side with the same sample.

    uv run python tests/test_contract.py      writes models/contracts/sample-run.json again
"""

import copy
import json
from dataclasses import replace
from datetime import UTC, date, datetime

import numpy as np
import pytest

from whitehall.common.contract import CONTRACTS, ContractError, OfficeTotals, RunInfo, check, dumps, to_document
from whitehall.common.types import (
    Environment,
    EnvironmentPart,
    Evidence,
    Lean,
    NomineeEffect,
    Office,
    PollAverage,
    PollStatus,
    SeatForecast,
)

SAMPLE = CONTRACTS / "sample-run.json"
AS_OF, ELECTION_DAY = date(2028, 9, 1), date(2028, 11, 7)

RUN = RunInfo(
    id="sample-run",
    model_key="sample",
    model_version="made-up-numbers",
    as_of=AS_OF,
    election_day=ELECTION_DAY,
    seed=9_007_199_254_740_993,  # one more than a JavaScript number can hold
    n_sims=1000,
    git_commit="sample",
    input_hash="0" * 64,
    input_dates={"polls": date(2028, 8, 30), "gdp": None},
    artifacts={"inputs": "local:models/inputs/sample.json"},
    started_at=datetime(2028, 9, 1, 12, tzinfo=UTC),
)


def sample_parts() -> dict:
    """Made-up numbers with every state a number can be missing in."""

    def average(
        place: str, status: PollStatus, margin: float | None, polls: int, matchup=None, office=Office.PRESIDENT
    ):
        newest = AS_OF if status in (PollStatus.AVERAGE, PollStatus.TOO_FEW) else date(2028, 3, 1)
        return PollAverage(
            office=office, place=place, as_of=AS_OF, status=status, margin=margin, sd=None if margin is None else 1.5,
            polls=polls, pollsters=polls, newest_end_date=newest if polls else None, method="sample", matchup=matchup,
        )  # fmt: skip

    return {
        "leans": [
            Lean("PA", 1.25, 3.0, (2020, 2024), "sample"),
            Lean("ME-02", -9.5, 4.0, (2024,), "sample", note="One election"),
        ],
        "environment": Environment(
            as_of=AS_OF, election_day=ELECTION_DAY, margin=1.5, sd=4.0, method="sample",
            parts=(
                EnvironmentPart("approval", "Approval", 1.5, 5.0, 1.0, date(2028, 8, 30), "Sample", {"net": -4.0}),
                EnvironmentPart("gdp", "The economy", None, None, 0, None, "Sample", {"reason": "missing"}),
            ),
        ),
        "poll_averages": [
            average("PA", PollStatus.AVERAGE, 2.5, 4, ("Democrat A", "Republican B")),
            average("ME-02", PollStatus.TOO_FEW, -6.0, 1),
            average("OH", PollStatus.STALE, None, 2),
            average("WY", PollStatus.NONE, None, 0),
            average("US", PollStatus.AVERAGE, 1.0, 3, office=Office.HOUSE),
        ],
        "forecasts": [
            SeatForecast(Office.PRESIDENT, "PA", False, 2.1, -3.0, 7.2, 0.7, "forecast"),
            SeatForecast(Office.SENATE, "OH", True, -4.0, -11.0, 3.0, 0.22, "forecast"),
            SeatForecast(Office.HOUSE, "PA-07", False, None, None, None, None, "insufficient_data", "New map"),
        ],
        "totals": [
            OfficeTotals(
                Office.PRESIDENT, 0.55, 0.44, 0.01, {251: 0.44, 269: 0.01, 270: 0.3, 306: 0.25},
                {
                    "tipping_points": {"PA": 0.3, "ME-02": 0.01},
                    "popular_vote_split": {"d_wins_vote_only": 0.06, "r_wins_vote_only": 0.01},
                    "control": {"probability_d": 0.55, "tie_rule": "The House chooses, and it is counted Republican"},
                },
            ),
            OfficeTotals(Office.SENATE, 0.4, 0.5, 0.1, {49: 0.5, 50: 0.1, 51: 0.4}),
        ],
        "nominee_effects": [
            NomineeEffect("democrat-a", "D", 0.8, 2.0, Evidence.THIN, 4, 3, "PA", 1.0, False, "sample"),
            NomineeEffect("republican-b", "R", 0.0, 3.0, Evidence.NONE, 0, 0, None, 0.0, False, "sample"),
        ],
    }  # fmt: skip


def sample_document() -> dict:
    return to_document(RUN, **sample_parts())


def test_the_committed_sample_is_current():
    assert json.loads(SAMPLE.read_text()) == sample_document(), "Run `uv run python tests/test_contract.py`"


def test_a_seed_survives_the_trip():
    assert int(sample_document()["run"]["seed"]) == RUN.seed


def test_numpy_numbers_become_json():
    seat = SeatForecast(Office.PRESIDENT, "PA", False, *np.array([2.0, -1.0, 5.0, 0.7]), "forecast")
    assert dumps(to_document(RUN, forecasts=[seat])["forecasts"]).startswith('[{"high": 5.0')


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (("forecasts", 0, "winProbabilityD"), 1.2),
        (("forecasts", 0, "winProbabilityD"), None),  # a forecast without its chance
        (("forecasts", 2, "winProbabilityD"), 0.5),  # "insufficient data" must not turn into 50%
        (("forecasts", 2, "reason"), None),
        (("forecasts", 0, "place"), "Pennsylvania"),
        (("pollAverages", 3, "margin"), 0),  # no polling is not a tie
        (("environment", "parts", 1, "weight"), 0.2),
        (("leans", 0, "sd"), -1),
        (("run", "asOf"), "2028-02-30"),
        (("run", "seed"), 7),
        (("totals", 0, "extras", "tippingPoints", "PA"), 3),
        (("contractVersion",), "2"),
        (("surprise",), 1),
    ],
)
def test_a_mismatch_is_refused(path, value):
    document = copy.deepcopy(sample_document())
    target = document
    for step in path[:-1]:
        target = target[step]
    target[path[-1]] = value
    with pytest.raises(ContractError):
        check(document, "forecast-run")


def test_numbers_that_do_not_add_up_are_refused():
    totals = sample_parts()["totals"][1]
    with pytest.raises(ContractError, match="chances add up"):
        to_document(RUN, totals=[replace(totals, tie_probability=0.3)])
    with pytest.raises(ContractError, match="distribution add up"):
        to_document(RUN, totals=[replace(totals, distribution={50: 0.5})])
    with pytest.raises(ContractError, match="range runs"):
        to_document(RUN, forecasts=[SeatForecast(Office.SENATE, "OH", False, 0, 3, -3, 0.5, "forecast")])


def test_nan_is_refused():
    with pytest.raises(ContractError, match="no word for"):
        to_document(RUN, leans=[Lean("PA", float("nan"), 1, (2024,), "sample")])


if __name__ == "__main__":
    SAMPLE.write_text(dumps(sample_document(), indent=2) + "\n")
    print(f"Wrote {SAMPLE}")
