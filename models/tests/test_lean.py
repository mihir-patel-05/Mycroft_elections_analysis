import re

import numpy as np
import polars as pl
import pytest

from whitehall.common.places import DISTRICTS, STATES, UNITS
from whitehall.common.results import REPO, SCHEMA, results_from_files, swap_parties, two_party_margin
from whitehall.lean.districts import load_districts, swap_district_parties
from whitehall.lean.history import HOME_STATES, read_history
from whitehall.lean.home_state import HomeEffect, home_state_effect, home_state_effects
from whitehall.lean.model import DEFAULT, LeanSettings, lean_errors, presidential_leans, state_sds
from whitehall.lean.tune import LAST_TUNING_YEAR, SAME_AS_LAST, average_errors, typical_miss

NOMINEES = {2000: ("AL GORE", "GEORGE W. BUSH"), 2004: ("JOHN KERRY", "GEORGE W. BUSH"),
            2008: ("BARACK OBAMA", "JOHN MCCAIN")}  # fmt: skip
NO_DISTRICTS = load_districts().clear()


@pytest.fixture(scope="module")
def results() -> pl.DataFrame:
    return results_from_files()


def made_up(margins: dict[int, dict[str, float]]) -> pl.DataFrame:
    """Every state casts 2,000 votes and ties, except the margins given. Keep them adding up to 0: a tied nation."""
    rows = []
    for year, by_state in margins.items():
        d_name, r_name = NOMINEES[year]
        for state in STATES:
            margin = by_state.get(state, 0.0)
            rows.append(
                {"office": "PRESIDENT", "year": year, "place": state, "state": state, "special": False,
                 "stage": "GENERAL", "votes_d": round(1000 + 10 * margin), "votes_r": round(1000 - 10 * margin),
                 "votes_o": None, "name_d": d_name, "name_r": r_name, "contested": True, "margin": margin}
            )  # fmt: skip
    return pl.DataFrame(rows, schema=SCHEMA)


def test_a_lean_worked_out_by_hand():
    results = made_up({2004: {"PA": 20, "OH": -20}, 2008: {"PA": 10, "OH": -10}})
    settings = LeanSettings(
        elections=2, decay=0.5, home_effect=HomeEffect.NONE, error_elections=4, error_prior=4, offset_error=3,
        offset_unknown=10,
    )  # fmt: skip
    leans = presidential_leans(results, 2012, districts=NO_DISTRICTS, settings=settings)
    assert leans["PA"].lean == pytest.approx((10 + 0.5 * 20) / 1.5)
    assert leans["OH"].lean == pytest.approx(-leans["PA"].lean) and leans["IA"].lean == 0
    # In 2008 the lean from 2004 missed Pennsylvania and Ohio by 10 and every other state by 0.
    everywhere = (100 + 100) / 51
    assert leans["PA"].sd == pytest.approx(((4 * everywhere + 100) / 5) ** 0.5)
    assert leans["IA"].sd == pytest.approx((4 * everywhere / 5) ** 0.5)
    assert leans["PA"].elections == (2004, 2008)


def test_the_home_state_effect_is_found_and_taken_out():
    # Gore, Kerry and Obama run 6 better at home in TN, MA and IL; Bush and McCain in TX and AZ.
    results = made_up({2000: {"TN": 6, "TX": -6}, 2004: {"MA": 6, "TX": -6}, 2008: {"IL": 6, "AZ": -6}})
    effect, sd = home_state_effect(results, 2012)
    assert effect == pytest.approx(6) and sd == pytest.approx(0, abs=1e-9)
    leans = presidential_leans(results, 2012, districts=NO_DISTRICTS)
    assert all(leans[s].lean == pytest.approx(0, abs=1e-9) for s in ("IL", "AZ", "MA", "TX"))


def test_the_home_state_effect_on_the_tuning_years(results):
    effects = home_state_effects(results, LAST_TUNING_YEAR + 1)
    assert set(effects) == set(STATES)
    assert effects["CA"] == pytest.approx((2.4, 0.6), abs=0.06) and effects["AZ"] == pytest.approx((7.7, 1.9), abs=0.06)
    average, sd = home_state_effect(results, LAST_TUNING_YEAR + 1)
    assert average == pytest.approx(5.9, abs=0.05) and sd == pytest.approx(1.5, abs=0.05)
    swapped = home_state_effects(swap_parties(results), LAST_TUNING_YEAR + 1)
    assert all(swapped[s] == pytest.approx(effects[s]) for s in STATES)


def test_the_home_state_effect_is_smaller_in_larger_states(results):
    effects = home_state_effects(results, 2012)
    size = read_history(results, 2012).size[-1]
    by_size = [effects[s] for _, s in sorted(zip(size, STATES, strict=True))]
    assert by_size == sorted(by_size, reverse=True) and by_size[-1][0] > 0


def test_not_knowing_the_home_state_effect_widens_the_states_it_was_taken_from(results):
    # Before 2012: Illinois and Arizona were home in 2008 (weight 1), Massachusetts and Texas in 2004 (weight 0.1).
    history = read_history(results, 2012)
    sds = state_sds(history, DEFAULT)
    squared = lean_errors(history, DEFAULT)[-DEFAULT.error_elections :] ** 2
    n = DEFAULT.error_prior
    before = np.sqrt((n * squared.mean() + squared.sum(axis=0)) / (n + len(squared)))
    effects = home_state_effects(results, 2012)
    share = {"IL": 1 / 1.1, "AZ": 1 / 1.1, "MA": 0.1 / 1.1, "TX": 0.1 / 1.1}
    for i, state in enumerate(STATES):
        assert sds[i] == pytest.approx(np.hypot(before[i], share.get(state, 0) * effects[state][1]))


def test_a_home_state_nobody_recorded_is_an_error_not_a_zero(results):
    renamed = results.with_columns(name_d=pl.lit("SOMEONE NEW"))
    with pytest.raises(ValueError, match="no home state for SOMEONE NEW"):
        read_history(renamed, 2016)


@pytest.mark.parametrize("target", [2012, 2028])
def test_every_place_has_a_lean(results, target):
    leans = presidential_leans(results, target)
    assert tuple(leans) == UNITS
    assert all(lean.place == place and lean.sd > 0 for place, lean in leans.items())
    assert all(year < target for lean in leans.values() for year in lean.elections)


def test_later_results_change_nothing(results):
    later = pl.col("year") >= 2012
    changed = results.with_columns(
        votes_d=pl.when(later).then(pl.col("votes_r") * 3).otherwise("votes_d"),
        margin=pl.when(later).then(50.0).otherwise("margin"),
    )
    districts = load_districts()
    changed_districts = districts.with_columns(votes_d=pl.when(later).then(1).otherwise("votes_d"))
    assert presidential_leans(changed, 2012, districts=changed_districts) == presidential_leans(results, 2012)
    assert home_state_effect(changed, 2012) == home_state_effect(results, 2012)


@pytest.mark.parametrize("target", [2000, 2012, 2028])
def test_swapping_the_parties_negates_every_lean(results, target):
    leans = presidential_leans(results, target)
    swapped = presidential_leans(swap_parties(results), target, districts=swap_district_parties(load_districts()))
    for place, lean in leans.items():
        assert swapped[place].lean == pytest.approx(-lean.lean, abs=1e-9)
        assert swapped[place].sd == pytest.approx(lean.sd, abs=1e-9)


def test_a_district_without_results_is_wide_not_zero(results):
    known = presidential_leans(results, 2012)
    unknown = presidential_leans(results, 2012, districts=NO_DISTRICTS)
    for place in DISTRICTS:
        state = unknown[place[:2]]
        assert unknown[place].lean == state.lean != 0
        assert unknown[place].sd > known[place].sd > state.sd
        assert "No results by district" in unknown[place].note
    one = presidential_leans(results, 2012, districts=load_districts().filter(pl.col("year") == 2008))
    assert unknown["NE-02"].sd > one["NE-02"].sd > known["NE-02"].sd


def test_one_past_election_is_not_enough(results):
    with pytest.raises(ValueError, match="two presidential elections"):
        presidential_leans(results, 1980)


def test_the_settings_beat_the_same_as_last_election_on_the_tuning_years(results):
    history = read_history(results, LAST_TUNING_YEAR + 1)
    chosen, rival = (typical_miss(average_errors(history, s)) for s in (DEFAULT, SAME_AS_LAST))
    assert chosen == pytest.approx(6.81, abs=0.01) and rival == pytest.approx(6.96, abs=0.01)


def test_district_votes_add_up_to_the_state(results):
    states = results.filter(pl.col("office") == "PRESIDENT").select("year", "state", "margin", "votes_d", "votes_r")
    totals = (
        load_districts()
        .group_by("year", pl.col("district").str.slice(0, 2).alias("state"))
        .agg(pl.sum("votes_d").alias("d"), pl.sum("votes_r").alias("r"))
        .join(states, on=["year", "state"], how="left", validate="1:1")
    )
    assert len(totals) == 20
    for year, state, d, r, margin, votes_d, votes_r in totals.iter_rows():
        if (year, state) == (2004, "ME"):
            continue  # The site's statewide file is about 54,000 votes short of Maine's own count.
        assert (d + r) == pytest.approx(votes_d + votes_r, rel=0.01), (year, state)
        assert two_party_margin(d, r) == pytest.approx(margin, abs=0.6), (year, state)


def test_district_winners_match_the_website():
    source = (REPO / "CODE/src/features/simulator/electoralVotes.ts").read_text()
    block = source.split("DISTRICT_BASELINES: Record<number, Record<string, ")[1].split("};")[0]
    found = 0
    for year, entries in re.findall(r"(\d{4}): \{([^}]*)\}", block):
        rows = load_districts().filter(pl.col("year") == int(year))
        for state, number, winner in re.findall(r'"(\w\w)-(\d)": "([DR])"', entries):
            row = rows.row(by_predicate=pl.col("district") == f"{state}-0{number}", named=True)
            assert ("D" if row["votes_d"] > row["votes_r"] else "R") == winner
            found += 1
    assert found == 6


def test_the_home_state_table_is_complete():
    table = pl.read_csv(HOME_STATES)
    assert len(table) == 13 * 4 and table.null_count().sum_horizontal().item() == 0
    assert table.group_by("year", "office", "party").len()["len"].max() == 1
    assert set(table["home_state"]) <= set(STATES)
