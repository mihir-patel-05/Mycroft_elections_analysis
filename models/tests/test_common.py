import re

import polars as pl
import pytest

from whitehall.common.places import (
    DIVISION_OF,
    ELECTORAL_VOTES,
    STATE_ELECTORAL_VOTES,
    STATES,
    TOTAL_ELECTORAL_VOTES,
    UNITS,
)  # fmt: skip
from whitehall.common.results import REPO, national_margins, results_from_files, swap_parties, two_party_margin


@pytest.fixture(scope="module")
def results() -> pl.DataFrame:
    return results_from_files()


def test_electoral_votes_match_the_website():
    source = (REPO / "CODE/src/features/simulator/electoralVotes.ts").read_text()
    block = source.split("ELECTORAL_VOTES: Record<string, number> = {")[1].split("};")[0]
    assert {s: int(v) for s, v in re.findall(r"([A-Z]{2}): (\d+)", block)} == STATE_ELECTORAL_VOTES
    assert len(UNITS) == 56 and sum(ELECTORAL_VOTES.values()) == TOTAL_ELECTORAL_VOTES
    assert set(DIVISION_OF) == set(STATES)


def test_every_presidential_state_result_is_there(results):
    counts = results.filter(pl.col("office") == "PRESIDENT").group_by("year").len()
    assert len(counts) == 13 and counts["len"].to_list() == [51] * 13


def test_national_margins(results):
    margins = national_margins(results)
    # Two-party popular vote from the FEC's totals: 2016 D+2.2, 2020 D+4.5, 2024 R+1.5.
    assert margins[2016] == pytest.approx(2.2, abs=0.1)
    assert margins[2020] == pytest.approx(4.5, abs=0.1)
    assert margins[2024] == pytest.approx(-1.5, abs=0.1)


def test_an_uncontested_race_has_no_margin(results):
    assert two_party_margin(1000, None) is None and two_party_margin(1000, 0) is None
    uncontested = results.filter(~pl.col("contested"))
    assert len(uncontested) > 0 and uncontested["margin"].null_count() == len(uncontested)


def test_swapping_the_parties_negates_the_margins(results):
    assert swap_parties(swap_parties(results)).equals(results)
    assert (swap_parties(results)["margin"] + results["margin"]).drop_nulls().abs().max() == 0
