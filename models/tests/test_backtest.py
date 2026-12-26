from dataclasses import replace
from math import log

import numpy as np
import polars as pl
import pytest

from whitehall.backtest import congress, president, run, scoring
from whitehall.backtest.congress import CongressTables, Race
from whitehall.backtest.president import PastTables
from whitehall.backtest.scoring import Calls, View
from whitehall.common.places import STATES, UNITS
from whitehall.common.results import results_from_files, swap_parties
from whitehall.common.runs import BacktestScore
from whitehall.common.types import Office
from whitehall.environment.history import swap_parties as swap_history
from whitehall.lean.districts import swap_district_parties

SIMS = 1000


@pytest.fixture(scope="module")
def results() -> pl.DataFrame:
    """Nothing here needs a held-out election, so none is loaded."""
    return results_from_files().filter(pl.col("year") <= 2014)


@pytest.fixture(scope="module")
def tables() -> CongressTables:
    return CongressTables()


@pytest.fixture(scope="module")
def other(tables) -> CongressTables:
    """Every table with the parties exchanged."""
    past = PastTables(swap_history(tables.past.history), swap_district_parties(tables.past.districts))
    return CongressTables(past, tables.seats.swap())


def rewritten(results: pl.DataFrame, year: int) -> pl.DataFrame:
    """Every vote from `year` on replaced. The names stay: who is on the ballot is known before the vote."""
    later = pl.col("year") >= year
    votes = {"votes_d": 900, "votes_r": 100}
    return results.with_columns(
        *(pl.when(later & pl.col(c).is_not_null()).then(v).otherwise(pl.col(c)).alias(c) for c, v in votes.items()),
        pl.when(later & pl.col("margin").is_not_null()).then(80.0).otherwise(pl.col("margin")).alias("margin"),
    )


# The scores, by hand


def test_scores_by_hand():
    chance, won = np.array([0.8, 0.3]), np.array([True, False])
    assert scoring.brier(chance, won) == pytest.approx((0.2**2 + 0.3**2) / 2)
    assert scoring.log_score(chance, won, 100) == pytest.approx(-(log(0.8) + log(0.7)) / 2)
    assert scoring.rmse(np.array([3.0, -4.0])) == pytest.approx(12.5**0.5)
    assert scoring.called(np.array([0.8, 0.3, 0.5, 0.9]), np.array([True, True, True, True])) == pytest.approx(2.5 / 4)


def test_a_sure_thing_that_fails_is_costly_but_finite():
    assert scoring.log_score(np.array([1.0]), np.array([False]), 100) == pytest.approx(-log(0.005))


def test_place_scores_by_hand():
    draws = np.array([[1.0, -4.0], [3.0, 2.0], [5.0, -4.0], [-1.0, -2.0]])  # means 2 and -2; chances 3/4 and 1/4
    found = scoring.place_scores(draws, np.array([5.0, 2.0]))
    assert found["margin_rmse"] == pytest.approx(((3**2 + 4**2) / 2) ** 0.5)
    assert found["margin_bias_d"] == pytest.approx(-3.5)
    assert found["brier"] == pytest.approx((0.25**2 + 0.75**2) / 2)
    assert found["called"] == pytest.approx(0.5)


def test_coverage_by_hand():
    draws = np.repeat(np.arange(101.0)[:, None], 4, axis=1)
    actual = np.array([50.0, 76.0, 8.0, 99.0])
    found = [scoring.coverage(draws, actual, level) for level in (0.5, 0.8, 0.95)]  # 25-75, 10-90, 2.5-97.5
    assert found == pytest.approx([0.25, 0.5, 0.75])


def test_rivals_by_hand():
    guesses = president.rival_guesses(np.array([5.0, -3.0]), last_national=2.0, national=6.0)
    found = {name: (list(places), nation) for name, (places, nation) in guesses.items()}
    assert found == {
        "same_as_last_time": ([5.0, -3.0], 2.0),
        "uniform_swing": ([9.0, 1.0], 6.0),
        "even_race": ([3.0, -5.0], 0.0),
    }


def test_a_rival_gets_the_models_errors():
    draws = np.random.default_rng(1).normal(3, 5, (500, 2))
    moved = scoring.recentre(draws, np.array([-1.0, 10.0]))
    np.testing.assert_allclose(moved.mean(axis=0), [-1, 10])
    np.testing.assert_allclose(np.cov(moved.T), np.cov(draws.T))


def calls(year: int, chance: list[float], won: list[bool]) -> Calls:
    actual = np.where(won, 4.0, -4.0)
    names = tuple(f"place {i}" for i in range(len(won)))
    return Calls(View(Office.PRESIDENT, year, 7), names, np.array(chance), np.zeros(len(won)), actual)


def test_calibration_counts_favorites_and_withholds_thin_bins():
    # 75% and 25% for the Democrat are the same call about the favorite. 15 of 20 come true.
    made = [calls(1984, [0.75] * 10, [True] * 8 + [False] * 2), calls(1988, [0.25] * 10, [False] * 7 + [True] * 3)]
    bins = scoring.calibration([*made, calls(1992, [0.55] * 19 + [1.0], [True] * 20)])
    at = {(b.low, b.high): b for b in bins}
    seventies = at[(0.7, 0.8)]
    assert (seventies.n, seventies.elections, seventies.said, seventies.happened) == (20, 2, 0.75, 0.75)
    assert (at[(0.5, 0.6)].n, at[(0.5, 0.6)].said, at[(0.5, 0.6)].happened) == (19, None, None)
    assert at[(0.95, 1.0)].n == 1
    assert scoring.calibration([]) == []


def test_surprises_name_the_favorites_that_lost():
    found = scoring.surprises([calls(1984, [0.95, 0.03, 0.92, 0.6], [False, True, True, False])])
    assert [(s.place, round(s.chance, 2), s.actual) for s in found] == [("place 1", 0.97, 4.0), ("place 0", 0.95, -4.0)]


def test_pooling_weights_places_and_squares_signed_misses():
    view = [View(Office.HOUSE, y, 7) for y in (2006, 2008)]
    rows = [
        *view[0].rows("national_error", 3.0, 1, {"even_race": 6.0}),
        *view[1].rows("national_error", -4.0, 1, {"even_race": -8.0}),
        *view[0].rows("brier", 0.1, 30),
        *view[1].rows("brier", 0.2, 10),
    ]
    miss = scoring.pooled(rows, Office.HOUSE, "tuned_on", "national_error", 7)
    assert (miss.value, miss.rivals["even_race"]) == pytest.approx((12.5**0.5, 50**0.5))
    brier = scoring.pooled(rows, Office.HOUSE, "tuned_on", "brier", 7)
    assert (brier.value, brier.n, brier.elections, brier.rivals) == (pytest.approx(0.125), 40, 2, {})
    assert scoring.pooled(rows, Office.HOUSE, "held_out", "brier", 7) is None


# Tuning years and held-out years


def test_labels_follow_the_spec():
    assert {y: scoring.split_of(Office.PRESIDENT, y) for y in (2012, 2016)} == {2012: "tuned_on", 2016: "held_out"}
    for office in (Office.SENATE, Office.HOUSE):
        assert [scoring.split_of(office, y) for y in (2014, 2016)] == ["tuned_on", "held_out"]
    assert scoring.years(Office.PRESIDENT)[-1] == 2012
    assert scoring.years(Office.PRESIDENT, held_out=True)[-3:] == [2016, 2020, 2024]
    assert scoring.years(Office.SENATE)[-1] == scoring.years(Office.HOUSE)[-1] == 2014
    assert scoring.years(Office.HOUSE, held_out=True)[-1] == 2024


def test_held_out_years_need_the_flag(results):
    with pytest.raises(PermissionError, match="held out"):
        president.score_year(results, 2016, 7)
    with pytest.raises(PermissionError, match="held out"):
        congress.score_year(results, Office.SENATE, 2016, 7)


def test_run_all(results, monkeypatch):
    for office, year in {Office.PRESIDENT: 2008, Office.SENATE: 2012, Office.HOUSE: 2012}.items():
        monkeypatch.setitem(scoring.FIRST_YEAR, office, year)
    rows = run.run_all(results, held_out=False, seed=3, n_sims=SIMS)
    assert {(r.office, r.year) for r in rows} == {
        (Office.PRESIDENT, 2008), (Office.PRESIDENT, 2012), (Office.SENATE, 2012), (Office.SENATE, 2014),
        (Office.HOUSE, 2012), (Office.HOUSE, 2014),
    }  # fmt: skip
    assert {r.split for r in rows} == {"tuned_on"}
    keys = [(r.office, r.year, r.split, r.metric, r.rival) for r in rows]
    assert len(set(keys)) == len(keys)  # the database's unique index
    assert all(np.isfinite(r.value) and r.n > 0 and (r.rival is None) == (r.rival_value is None) for r in rows)
    assert {r.metric.split("@")[0] for r in rows} == set(scoring.METRICS)
    # The same seed gives the same rows, and later elections in the table change nothing.
    nonsense = results.filter(pl.col("year") == 2014).with_columns(pl.lit(2016, pl.Int32).alias("year"))
    assert run.run_all(pl.concat([results, nonsense]), held_out=False, seed=3, n_sims=SIMS) == rows


# Only the past goes in


def test_the_presidents_forecast_sees_only_earlier_elections(results, tables):
    history = tables.past.history
    later = replace(
        history,
        elections=tuple(replace(e, margin=70.0) if e.year >= 2004 else e for e in history.elections),
        approval=history.approval.with_columns(
            approve=pl.when(pl.col("end_date").dt.year() >= 2004).then(1.0).otherwise(pl.col("approve"))
        ),
    )
    districts = tables.past.districts.with_columns(
        votes_d=pl.when(pl.col("year") >= 2004).then(1).otherwise(pl.col("votes_d"))
    )
    settings = {"seed": 1, "n_sims": SIMS}
    now = president.forecast(results, 2004, 365, tables=tables.past, **settings)
    changed = president.forecast(rewritten(results, 2004), 2004, 365, tables=PastTables(later, districts), **settings)
    np.testing.assert_array_equal(now.margins, changed.margins)


@pytest.mark.parametrize("year", [2010, 2012])
@pytest.mark.parametrize("office", [Office.SENATE, Office.HOUSE])
def test_a_congress_forecast_sees_only_earlier_elections(results, tables, office, year):
    drawn = []
    for frame in (results, rewritten(results, year)):
        race = Race(frame, office, year, tables)
        seats = race.draw(race.presidential(7, 1, SIMS), 7, 1)
        drawn.append((seats.margins, *race.rival_guesses(2.0).values()))
    for now, changed in zip(*drawn, strict=True):
        np.testing.assert_array_equal(now, changed)


# Both parties are treated alike


def assert_mirrored(rows: list[BacktestScore], others: list[BacktestScore]) -> None:
    signed = ("margin_bias_d", "national_error", "seats_error")
    for a, b in zip(rows, others, strict=True):
        assert (a.metric, a.rival, a.n) == (b.metric, b.rival, b.n)
        sign = -1 if a.metric.split("@")[0] in signed else 1
        assert a.value == pytest.approx(sign * b.value, abs=1e-6)
        if a.rival:
            assert a.rival_value == pytest.approx(sign * b.rival_value, abs=1e-6)


def test_a_party_swap_mirrors_the_presidents_scores(results, tables, other):
    a, made = president.score_year(results, 2000, 90, n_sims=SIMS, tables=tables.past)
    b, made_b = president.score_year(swap_parties(results), 2000, 90, n_sims=SIMS, tables=other.past)
    assert_mirrored(a, b)
    np.testing.assert_allclose(made.chance_d, 1 - made_b.chance_d)


@pytest.mark.parametrize("year", [2008, 2010])
@pytest.mark.parametrize("office", [Office.SENATE, Office.HOUSE])
def test_a_party_swap_mirrors_congress_scores(results, tables, other, office, year):
    a, _, gaps = congress.score_year(results, office, year, 680, n_sims=SIMS, tables=tables)
    b, _, gaps_b = congress.score_year(swap_parties(results), office, year, 680, n_sims=SIMS, tables=other)
    assert_mirrored(a, b)
    assert gaps == gaps_b


# What happened


@pytest.mark.parametrize(
    ("year", "votes_d", "d_wins"),
    [(1988, 112, False), (1992, 370, True), (2000, 267, False), (2004, 252, False), (2012, 332, True)],
)
def test_past_electoral_votes(results, tables, year, votes_d, d_wins):
    """As the states voted: one elector in 1988, 2000 and 2004 did otherwise."""
    votes = president.electoral_votes(results, year)
    margins = president.unit_margins(results, year, tables.past.districts)
    assert votes.sum() == 538
    assert (margins > 0) @ votes == votes_d
    assert president.wins(margins[None, :], votes)[0] == d_wins


def test_nebraska_voted_as_one_before_1992(results):
    votes = dict(zip(UNITS, president.electoral_votes(results, 1988), strict=True))
    assert (votes["NE"], votes["NE-02"], votes["ME"], votes["ME-02"]) == (5, 0, 2, 1)


def test_a_chamber_is_scored_only_when_every_seat_has_a_forecast(results, tables):
    rows, made, gaps = congress.score_year(results, Office.HOUSE, 2012, 7, n_sims=SIMS, tables=tables)
    assert (gaps.seats, gaps.scored, gaps.not_forecast) == (435, 7, 428)
    assert "428 of 435" in gaps.chamber and not any(r.metric.startswith(("chamber", "seats")) for r in rows)
    assert len(made.won_d) == 7
    rows, _, gaps = congress.score_year(results, Office.SENATE, 2014, 7, n_sims=SIMS, tables=tables)
    assert gaps.chamber is None and any(r.metric == "chamber_brier@7d" for r in rows)


def test_every_state_is_scored_once(results, tables):
    rows, made = president.score_year(results, 2012, 7, n_sims=SIMS, tables=tables.past)
    assert len(made.won_d) == len(STATES) == 51
    assert {r.n for r in rows} == {1, 51}
