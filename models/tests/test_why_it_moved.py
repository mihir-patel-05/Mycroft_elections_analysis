from dataclasses import replace
from datetime import date

import pytest

from whitehall.common.places import DISTRICTS, STATES, UNITS
from whitehall.common.types import Environment, Lean, Office, PollAverage, PollStatus
from whitehall.forecast.why import FACTORS, RunInputs, why_it_moved

DAY = date(2028, 9, 1)
VOTES = dict.fromkeys(STATES, 1000.0) | {"CA": 9000.0, "TX": 7000.0}


def poll(place, margin):
    return PollAverage(Office.PRESIDENT, place, DAY, PollStatus.AVERAGE, margin, 1.5, 5, 4, DAY, "test")


def run(margin=1.0, polls=(), days_left=60, bump=0.0) -> RunInputs:
    leans = {
        u: Lean(u, (i % 11) - 5.0 + (bump if u == "PA" else 0), 6.0 if u in DISTRICTS else 5.0, (2008,), "test")
        for i, u in enumerate(UNITS)
    }
    env = Environment(DAY, date(2028, 11, 7), margin, 5.0, (), "test")
    return RunInputs.of(leans, env, polls, days_left=days_left, last_votes=VOTES)


BEFORE = run(polls=[poll("PA", 1.0), poll("US", 2.0)])
AFTER = run(3.0, [poll("PA", 4.0), poll("WI", 2.0), poll("US", 1.0)], days_left=30, bump=1.0)


@pytest.mark.parametrize("metric", ["margin:PA", "margin:US", "win:PA", "win:president"])
def test_the_parts_add_up_to_the_change(metric):
    why = why_it_moved(BEFORE, AFTER, metric, seed=3, n_sims=2_000)
    assert set(why.parts) == set(FACTORS)
    assert sum(why.parts.values()) == pytest.approx(why.after - why.before, abs=1e-12)
    assert why.after != why.before


def test_only_what_changed_gets_a_part():
    after = replace(BEFORE, environment=replace(BEFORE.environment, margin=4.0))
    why = why_it_moved(BEFORE, after, "margin:PA")
    assert why.parts["environment"] == pytest.approx(why.after - why.before) and why.parts["environment"] > 0
    assert all(part == 0 for factor, part in why.parts.items() if factor != "environment")
    assert set(why_it_moved(BEFORE, BEFORE, "win:president").parts.values()) == {0.0}


def test_going_back_gives_the_opposite_parts():
    there, back = why_it_moved(BEFORE, AFTER, "margin:PA"), why_it_moved(AFTER, BEFORE, "margin:PA")
    assert there.parts == pytest.approx({f: -p for f, p in back.parts.items()})


def test_swapping_the_parties_negates_the_parts():
    def swap(r: RunInputs) -> RunInputs:
        return replace(
            r,
            leans={u: replace(x, lean=-x.lean) for u, x in r.leans.items()},
            environment=replace(r.environment, margin=-r.environment.margin),
            state_polls=tuple(replace(p, margin=-p.margin) for p in r.state_polls),
            national_polls=tuple(replace(p, margin=-p.margin) for p in r.national_polls),
        )

    for metric in ("margin:PA", "win:president"):
        a = why_it_moved(BEFORE, AFTER, metric, n_sims=2_000)
        b = why_it_moved(swap(BEFORE), swap(AFTER), metric, n_sims=2_000)
        assert a.parts == pytest.approx({f: -p for f, p in b.parts.items()}, abs=1e-12)


def test_an_unknown_metric_is_refused():
    with pytest.raises(ValueError):
        why_it_moved(BEFORE, AFTER, "win:XX")
