from dataclasses import replace
from datetime import date, timedelta

import polars as pl
import pytest

from whitehall.common.types import Environment
from whitehall.environment import tune
from whitehall.environment.history import Election, History, Reading, load_history, swap_parties
from whitehall.environment.model import (
    DEFAULT,
    EnvironmentInputs,
    Settings,
    estimate,
    fit,
    inputs_for_backtest,
    inputs_from_polls_and_fred,
    national_sd,
)

AS_OF = date(2026, 12, 26)
ELECTION_DAY = date(2028, 11, 7)


@pytest.fixture(scope="module")
def history() -> History:
    return load_history()


@pytest.fixture
def inputs(history: History) -> EnvironmentInputs:
    return EnvironmentInputs(
        president_party="R",
        terms=1,
        president_on_ballot=False,
        approval=Reading(-20.0, date(2026, 12, 14)),
        growth=Reading(3.0, date(2026, 12, 23)),
        history=history,
    )


def part(env: Environment, key: str):
    return next(p for p in env.parts if p.key == key)


@pytest.mark.parametrize(("terms", "on_ballot"), [(1, True), (1, False), (2, False), (3, True)])
def test_swapping_the_parties_negates_the_margin_and_keeps_the_error(inputs, history, terms, on_ballot):
    given = replace(inputs, terms=terms, president_on_ballot=on_ballot, generic_ballot=Reading(4.0, date(2026, 12, 20)))
    swapped = replace(
        given,
        president_party="D",
        generic_ballot=Reading(-4.0, date(2026, 12, 20)),
        history=swap_parties(history),
    )
    a, b = estimate(given, AS_OF, ELECTION_DAY), estimate(swapped, AS_OF, ELECTION_DAY)
    assert a.margin != 0
    assert b.margin == -a.margin
    assert b.sd == a.sd
    for x, y in zip(a.parts, b.parts, strict=True):
        assert (x.key, x.weight, x.sd) == (y.key, y.weight, y.sd)
        assert (x.margin is None) == (y.margin is None)
        assert x.margin is None or y.margin == -x.margin


def test_missing_parts_are_none_with_no_weight(inputs):
    env = estimate(inputs, AS_OF, ELECTION_DAY)
    for key in ("generic_ballot", "special_elections"):
        assert (part(env, key).margin, part(env, key).sd, part(env, key).weight) == (None, None, 0.0)
    assert sum(p.weight for p in env.parts) == pytest.approx(1)

    nothing = estimate(replace(inputs, approval=None, growth=None), AS_OF, ELECTION_DAY)
    assert part(nothing, "fundamentals").margin is None
    assert part(nothing, "fundamentals").weight == 0.0
    assert part(nothing, "history").weight == 1.0
    assert nothing.sd == pytest.approx(env.sd, abs=0.05), "knowing less never narrows the range"


def test_one_missing_input_is_left_out_not_read_as_zero(inputs):
    missing = estimate(replace(inputs, growth=None), AS_OF, ELECTION_DAY)
    zero = estimate(replace(inputs, growth=Reading(0.0, date(2026, 12, 23))), AS_OF, ELECTION_DAY)
    detail = part(missing, "fundamentals").detail
    assert detail["growth"] is None
    assert "growth_points" not in detail
    assert missing.margin != zero.margin
    assert sum(p.weight for p in missing.parts) == pytest.approx(1)


def test_the_generic_ballot_is_shown_but_moves_nothing(inputs):
    env = estimate(replace(inputs, generic_ballot=Reading(6.0, date(2026, 12, 20))), AS_OF, ELECTION_DAY)
    ballot = part(env, "generic_ballot")
    assert (ballot.margin, ballot.weight, ballot.detail["status"]) == (6.0, 0.0, "not_used")
    assert env.margin == estimate(inputs, AS_OF, ELECTION_DAY).margin


@pytest.mark.parametrize("year", [1976, 2000, 2028])
@pytest.mark.parametrize("on_ballot", [True, False])
def test_the_error_never_shrinks_with_more_days_left(history, year, on_ballot):
    errors = [
        national_sd(days, before_year=year, president_on_ballot=on_ballot, history=history)
        for days in range(0, 1461, 10)
    ]
    assert errors == sorted(errors)
    assert errors[-1] > errors[0] > 0


def test_nothing_from_the_future_is_used(history):
    """Rewriting everything from a backtest's day onward leaves its inputs and its estimate as they were."""
    day_of = next(e.day for e in history.elections if e.year == 1996)
    day = day_of - timedelta(180)
    altered = History(
        elections=tuple(replace(e, margin=40.0) if e.year >= 1996 else e for e in history.elections),
        approval=history.approval.with_columns(
            approve=pl.when(pl.col("end_date") > day).then(99.0).otherwise(pl.col("approve"))
        ),
        gdp=history.gdp.with_columns(
            growth_2q=pl.when(pl.col("known_on") > day).then(-30.0).otherwise(pl.col("growth_2q"))
        ),
    )
    results = []
    for table in (history, altered):
        known = inputs_for_backtest(1996, 180, history=table)
        assert known.approval.day <= day
        assert known.growth.day <= day
        results.append((known.approval, known.growth, estimate(known, day, day_of)))
    assert results[0] == results[1]


def test_a_reading_from_after_the_day_is_refused(inputs):
    with pytest.raises(ValueError, match="not known"):
        estimate(inputs, date(2026, 12, 1), ELECTION_DAY)


def test_a_backtest_knows_who_was_running_on_the_day(history):
    """Johnson withdrew on March 31, 1968, 219 days before the election."""
    assert inputs_for_backtest(1968, 220, history=history).president_on_ballot
    assert not inputs_for_backtest(1968, 219, history=history).president_on_ballot


def test_a_worked_example():
    """Eight elections where the margin was always half the approval rating, and the rating never moved.

    The slope is 0.5 with no error, readings fade at the slowest rate allowed (3000 days), approval's spread is 20 and
    past margins' is 10. A +30 rating 300 days out keeps exp(-0.1) of itself: 27.145, worth 13.573 points.
    Error: 0.5 * 20 * sqrt(1 - exp(-0.2)) = 4.258. Weight: 100 / (100 + 18.127) = 0.8465.
    Blend: 0.8465 * 13.573 = 11.490, error 0.8465 * 4.258 + 0.1535 * 10 = 5.139.
    """
    elections, polls = [], []
    for i in range(8):
        day, net = date(1960 + 4 * i, 11, 4), 20.0 if i % 2 else -20.0
        elections.append(Election(day.year, day, net / 2, "D", 1, True, None))
        for before in (745, 20):
            end = day - timedelta(before)
            polls.append({"president": str(i), "end_date": end, "approve": 50 + net / 2, "disapprove": 50 - net / 2})
    history = History(tuple(elections), pl.DataFrame(polls), pl.DataFrame())
    settings = Settings(inputs=("approval",), growth_measure="growth_2q", open_seat=1.0, history_elections=None)
    election_day = date(1992, 11, 3)
    as_of = election_day - timedelta(300)
    given = EnvironmentInputs("D", 1, True, approval=Reading(30.0, as_of), history=history)
    env = estimate(given, as_of, election_day, settings=settings)
    assert part(env, "fundamentals").margin == pytest.approx(13.5726, abs=1e-3)
    assert part(env, "fundamentals").sd == pytest.approx(4.2576, abs=1e-3)
    assert part(env, "fundamentals").weight == pytest.approx(0.84655, abs=1e-4)
    assert env.margin == pytest.approx(11.4898, abs=1e-3)
    assert env.sd == pytest.approx(5.1388, abs=1e-3)


def test_inputs_from_loaded_numbers(history):
    levels = [(date(2026, 1, 1), 100.0), (date(2026, 4, 1), 101.0), (date(2026, 7, 1), 102.0)]
    given = inputs_from_polls_and_fred(
        president_party="R",
        terms=1,
        president_on_ballot=False,
        net_approval=-20.0,
        approval_day=date(2026, 12, 14),
        real_gdp=levels,
        gdp_published_on=date(2026, 12, 23),
        history=history,
    )
    assert given.growth.value == pytest.approx(100 * (1.02**2 - 1))
    assert given.growth.period == "2026Q3"
    assert given.generic_ballot is None
    with pytest.raises(ValueError, match="day"):
        inputs_from_polls_and_fred(president_party="R", terms=1, president_on_ballot=False, net_approval=-20.0)


def test_at_most_three_inputs_and_enough_elections(history):
    assert len(DEFAULT.inputs) <= 3
    with pytest.raises(ValueError, match="needed"):
        fit(history, 1968)


def test_tuning_refuses_the_held_out_elections(history):
    with pytest.raises(ValueError, match="held-out"):
        tune.score(history, DEFAULT, years=(2012, 2016))


def test_the_generic_ballot_did_worse_than_an_even_race(history):
    ballot, even = tune.generic_ballot_misses(history)
    assert ballot > even
