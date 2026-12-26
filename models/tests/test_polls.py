"""Model 3: the average, checked against the site's TypeScript, and the trend."""

import hashlib
import json
import re
from dataclasses import replace
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

from whitehall.common.results import REPO
from whitehall.common.types import Office, PollStatus
from whitehall.polls.average import average, averages, compute_average, round1
from whitehall.polls.trend import TrendSettings, fit_trend, trend, trend_average
from whitehall.polls.types import Poll, PollAnswer, Question

FIXTURE = Path(__file__).parent / "fixtures" / "polls" / "average-v1.json"
AS_OF = date(2028, 10, 20)
PRESIDENT = Office.PRESIDENT


def poll(pollster="Pollster A", days_ago=1, d=48.0, r=46.0, names=("A", "B"), **changes) -> Poll:
    """A made-up head-to-head. `names` are the Democrat's and the Republican's keys."""
    base = Poll(
        id=f"{pollster}/{days_ago}/{names}",
        pollster=pollster,
        start_date=AS_OF - timedelta(days=days_ago + 2),
        end_date=AS_OF - timedelta(days=days_ago),
        sample_size=1000,
        population="LV",
        is_internal=False,
        partisan=None,
        office=PRESIDENT,
        place="PA",
        answers=(
            PollAnswer(f"Candidate {names[0]}", d, "DEM", names[0]),
            PollAnswer(f"Candidate {names[1]}", r, "REP", names[1]),
            PollAnswer("Undecided", 100 - d - r),
        ),
    )
    return replace(base, **changes)


def swap(p: Poll) -> Poll:
    other = {"DEM": "REP", "REP": "DEM"}
    return replace(p, answers=tuple(a._replace(party=other.get(a.party, a.party)) for a in p.answers))


# --- polls-avg-v1 against average.ts -------------------------------------------------------------------------------


def from_site(row: dict) -> Poll:
    return Poll(
        id=row["id"],
        pollster=row["pollster"],
        start_date=None,
        end_date=date.fromisoformat(row["endDate"]),
        sample_size=row["sampleSize"],
        population=row["population"],
        is_internal=row["isInternal"],
        partisan=None,
        office=PRESIDENT,
        place="PA",
        answers=tuple(PollAnswer(a["choice"], a["pct"], a["party"], a["candidateFecId"]) for a in row["answers"]),
    )


def test_the_python_average_equals_the_typescript_one():
    fixture = json.loads(FIXTURE.read_text())
    seen = set()
    for case in fixture["cases"]:
        got = compute_average([from_site(p) for p in case["polls"]], date.fromisoformat(fixture["asOf"]))
        want = case["expected"]
        seen.add(want["status"])
        assert {
            "status": got.status.value,
            "pollIds": list(got.poll_ids),
            "pollsterCount": got.pollster_count,
            "newestEndDate": got.newest_end_date and got.newest_end_date.isoformat(),
            "candidates": [
                {"key": c.key, "name": c.name, "party": c.party, "candidateFecId": c.candidate_key,
                 "pct": c.pct, "polls": c.polls}
                for c in got.candidates
            ],
            "leaderKey": got.leader_key,
            "margin": got.margin,
        } == {k: v for k, v in want.items() if k not in ("method", "windowDays", "asOf")}  # fmt: skip
    assert seen == {s.value for s in PollStatus}


def test_the_fixture_is_from_the_current_typescript():
    """If this fails, average.ts changed: port the change, then run fixtures/polls/generate.ts again."""

    def code(text: str) -> str:
        text = re.sub(r"/\*[\s\S]*?\*/", "", text)
        return re.sub(r"\s+", "", re.sub(r"^\s*//.*$", "", text, flags=re.MULTILINE))

    folder = REPO / "backend" / "src" / "services" / "polls"
    other = re.search(r"^const OTHER_ANSWER = .*$", (folder / "race-match.ts").read_text(), re.MULTILINE)[0]
    source = code((folder / "average.ts").read_text()) + code(other)
    assert hashlib.sha256(source.encode()).hexdigest() == json.loads(FIXTURE.read_text())["sourceSha256"]


def test_rounding_follows_javascript():
    assert [round1(x) for x in (0.25, -0.25, 0.35, 47.0)] == [0.3, -0.2, 0.4, 47.0]


# --- average() ------------------------------------------------------------------------------------------------------


def test_each_kind_of_missing_has_its_own_state():
    none = average([], PRESIDENT, "PA", AS_OF)
    assert (none.status, none.margin, none.sd, none.newest_end_date) == (PollStatus.NONE, None, None, None)
    assert average([poll()], PRESIDENT, "MI", AS_OF).status == PollStatus.NONE
    stale = average([poll(days_ago=40)], PRESIDENT, "PA", AS_OF)
    assert (stale.status, stale.margin, stale.sd, stale.polls) == (PollStatus.STALE, None, None, 0)
    assert stale.newest_end_date == AS_OF - timedelta(days=40)
    # A poll that hasn't ended yet doesn't exist yet.
    assert average([poll(days_ago=-1)], PRESIDENT, "PA", AS_OF).status == PollStatus.NONE


def test_one_pollster_is_reported_with_a_wide_range():
    one = average([poll()], PRESIDENT, "PA", AS_OF)
    assert one.status == PollStatus.TOO_FEW
    assert one.margin == pytest.approx(100 * 2 / 94)
    many = average([poll(f"Pollster {x}") for x in "ABCDEF"], PRESIDENT, "PA", AS_OF)
    assert many.status == PollStatus.AVERAGE and many.pollsters == 6
    assert one.sd > 4 and many.sd < one.sd / 2


def test_disagreement_widens_the_range():
    names = "ABCDEF"
    agree = average([poll(f"Pollster {x}") for x in names], PRESIDENT, "PA", AS_OF)
    apart = average(
        [poll(f"Pollster {x}", d=48 + s, r=46 - s) for x, s in zip(names, (5, -5) * 3, strict=True)],
        PRESIDENT, "PA", AS_OF,
    )  # fmt: skip
    assert apart.margin == pytest.approx(agree.margin)
    assert apart.sd > 1.5 * agree.sd


def test_matchups_are_never_mixed():
    polls = [poll(f"Pollster {x}", d=50, r=44) for x in "ABC"] + [
        poll(f"Pollster {x}", d=40, r=54, names=("C", "B")) for x in "AB"
    ]
    found = averages(polls, PRESIDENT, "PA", AS_OF)
    assert set(found) == {("A", "B"), ("C", "B")}
    picked = average(polls, PRESIDENT, "PA", AS_OF)
    assert picked == found["A", "B"] and picked.margin == pytest.approx(100 * 6 / 94)
    assert average(polls, PRESIDENT, "PA", AS_OF, matchup=("C", "B")).margin == pytest.approx(-100 * 14 / 94)
    assert average(polls, PRESIDENT, "PA", AS_OF, matchup=("D", "B")).status == PollStatus.NONE


def test_unnamed_nominees_have_no_matchup():
    answers = (PollAnswer("the Democratic candidate", 47, "DEM"), PollAnswer("Generic Republican", 45, "REP"))
    assert average([poll(answers=answers)], PRESIDENT, "PA", AS_OF).matchup is None


def test_primaries_and_one_party_ballots_are_not_a_margin():
    two_democrats = poll(answers=(PollAnswer("A", 40, "DEM"), PollAnswer("C", 35, "DEM"), PollAnswer("B", 20, "REP")))
    primary = poll(question=Question.PRIMARY)
    assert average([two_democrats, primary], PRESIDENT, "PA", AS_OF).status == PollStatus.NONE


def test_other_questions_are_read_only_when_asked_for():
    approval = poll(
        place="US", question=Question.APPROVAL, subject="President A",
        answers=(PollAnswer("Approve", 42), PollAnswer("Disapprove", 54), PollAnswer("Not sure", 4)),
    )  # fmt: skip
    assert average([approval], PRESIDENT, "US", AS_OF).status == PollStatus.NONE
    got = average([approval], PRESIDENT, "US", AS_OF, question=Question.APPROVAL)
    assert got.margin == pytest.approx(-100 * 12 / 96)
    congress = replace(approval, id="2", subject="Congress")
    with pytest.raises(ValueError, match="several subjects"):
        average([approval, congress], PRESIDENT, "US", AS_OF, question=Question.APPROVAL)
    ballot = poll(
        place="US", office=Office.HOUSE, question=Question.GENERIC_BALLOT, subject="2028",
        answers=(PollAnswer("Dem", 47), PollAnswer("Rep", 43)),
    )  # fmt: skip
    assert average([ballot], Office.HOUSE, "US", AS_OF, question=Question.GENERIC_BALLOT).margin > 0


def mixed_polls(seed: int, truth: float = 1.0, n: int = 12) -> list[Poll]:
    """Polls of a race that doesn't move, each pollster with its own constant bias."""
    rng = np.random.default_rng(seed)
    bias = rng.normal(0, 3, 8)
    out = []
    for i in range(n):
        who = i % 8
        size = int(rng.choice([500, 800, 1200]))
        share = rng.binomial(int(size / 1.3), 0.5 + (truth + bias[who]) / 200) / int(size / 1.3)
        out.append(
            poll(
                f"Pollster {who}",
                int(rng.integers(0, 28)),
                d=94 * share,
                r=94 * (1 - share),
                sample_size=size,
                id=str(i),
            )
        )
    return out  # fmt: skip


def test_swapping_the_parties_mirrors_the_average():
    polls = [*mixed_polls(1), poll("Pollster 1", names=("C", "B")), poll("Pollster 2", names=("C", "B"))]
    a = average(polls, PRESIDENT, "PA", AS_OF)
    b = average([swap(p) for p in polls], PRESIDENT, "PA", AS_OF)
    assert b.margin == pytest.approx(-a.margin) and b.sd == pytest.approx(a.sd)
    assert b.matchup == a.matchup[::-1] and b.status == a.status


def coverage(estimates, truth) -> float:
    """The share of runs whose 80% range holds the truth."""
    return float(np.mean([abs(e.margin - truth) < 1.2816 * e.sd for e in estimates]))


def test_the_average_range_holds_the_truth_about_as_often_as_it_says():
    runs = [average(mixed_polls(s), PRESIDENT, "PA", AS_OF) for s in range(400)]
    assert 0.74 < coverage(runs, 1.0) < 0.88
    assert np.mean([r.margin for r in runs]) == pytest.approx(1.0, abs=0.3)


# --- the trend ------------------------------------------------------------------------------------------------------


def moving_polls(seed: int, days: int = 120, n: int = 30, pollsters: int = 6) -> tuple[list[Poll], float, np.ndarray]:
    """Polls drawn from the model's own assumptions, the true margin on the last day, and the true house effects."""
    rng, s = np.random.default_rng(seed), TrendSettings()
    level = rng.normal(0, 5) + np.cumsum(rng.normal(0, s.daily_sd, days))
    house = rng.normal(0, s.house_sd, pollsters)
    out = []
    for i in range(n):
        day = int(rng.integers(0, days)) if i else days - 1
        who = i % pollsters
        seen = level[day] + house[who] + rng.normal(0, np.hypot(s.poll_sd, 100 * np.sqrt(s.design_effect / 940)))
        ago = days - 1 - day
        out.append(poll(f"Pollster {who}", ago, d=47 + 0.47 * seen, r=47 - 0.47 * seen, start_date=None, id=str(i)))
    return out, float(level[-1]), house


def test_the_trend_has_no_number_without_polls():
    none = trend_average([], PRESIDENT, "PA", AS_OF)
    assert (none.status, none.margin, none.sd, none.method) == (PollStatus.NONE, None, None, "polls-trend-v1")
    stale = trend_average([poll(days_ago=45)], PRESIDENT, "PA", AS_OF)
    assert (stale.status, stale.margin, stale.sd) == (PollStatus.STALE, None, None)
    only_internal = trend_average([poll(is_internal=True)], PRESIDENT, "PA", AS_OF)
    assert (only_internal.status, only_internal.margin) == (PollStatus.STALE, None)


def test_one_or_two_polls_give_a_wide_range():
    one = trend_average([poll()], PRESIDENT, "PA", AS_OF)
    assert one.status == PollStatus.TOO_FEW and one.margin == pytest.approx(100 * 2 / 94, abs=0.01) and one.sd > 4
    # A second poll from the same firm can't say whether the firm leans; one from another firm can.
    same = trend_average([poll(), poll(days_ago=8)], PRESIDENT, "PA", AS_OF)
    other = trend_average([poll(), poll("Pollster B", days_ago=8)], PRESIDENT, "PA", AS_OF)
    assert other.status == PollStatus.AVERAGE and other.sd < same.sd < one.sd


def test_the_smoother_equals_the_direct_solution():
    """The same model as one multivariate normal, conditioned on every poll at once."""
    polls, _, _ = moving_polls(3, days=40, n=12, pollsters=3)
    s = TrendSettings()
    got = fit_trend(polls, PRESIDENT, "PA", AS_OF)
    first = got.days[0].as_of
    day = np.array([(p.end_date - first).days for p in polls])
    who = np.array([p.pollster for p in polls])
    seen = np.array([100 * (p.answers[0].pct - p.answers[1].pct) / 94 for p in polls])
    share = np.array([p.answers[0].pct / 94 for p in polls])
    noise = 200**2 * share * (1 - share) * s.design_effect / 940 + s.poll_sd**2
    between = 200.0**2 + s.daily_sd**2 * np.minimum.outer(day, day) + s.house_sd**2 * (who[:, None] == who)
    solve = np.linalg.inv(between + np.diag(noise))
    for i, result in enumerate(got.days):
        if result.margin is None:
            continue
        to_polls = 200.0**2 + s.daily_sd**2 * np.minimum(i, day)
        assert result.margin == pytest.approx(to_polls @ solve @ seen, abs=1e-5)
        assert result.sd**2 == pytest.approx(200.0**2 + s.daily_sd**2 * i - to_polls @ solve @ to_polls, abs=1e-5)


def test_house_effects_add_up_to_zero_and_find_the_true_ones():
    held, likeness = [], []
    for seed in range(60):
        polls, _, truth = moving_polls(seed, n=90)
        houses = fit_trend(polls, PRESIDENT, "PA", AS_OF).houses
        found = np.array([h.effect for h in houses])
        assert abs(found.sum()) < 0.02
        held.extend(np.abs(found - truth) < 1.2816 * np.array([h.sd for h in houses]))
        likeness.append(np.corrcoef(found, truth)[0, 1])
    assert 0.7 < np.mean(held) < 0.9
    assert np.median(likeness) > 0.85


def test_a_pollster_that_leans_one_way_does_not_move_the_trend_when_it_polls_again():
    steady = [poll(f"Pollster {x}", days_ago=a, d=47, r=47) for x in "BCD" for a in (3, 23, 43)]
    leaning = [poll("Pollster A", days_ago=a, d=51, r=43) for a in (12, 22, 32, 42)]
    before = trend_average(steady + leaning, PRESIDENT, "PA", AS_OF)
    after = trend_average([*steady, *leaning, poll("Pollster A", days_ago=0, d=51, r=43)], PRESIDENT, "PA", AS_OF)
    assert abs(after.margin - before.margin) < 0.6


def test_the_trend_range_holds_the_truth_about_as_often_as_it_says():
    runs = []
    for seed in range(200):
        polls, truth, _ = moving_polls(seed)
        got = trend_average(polls, PRESIDENT, "PA", AS_OF)
        runs.append(replace(got, margin=got.margin - truth))
    assert 0.73 < coverage(runs, 0.0) < 0.87


def test_the_last_day_ignores_what_came_later():
    polls, _, _ = moving_polls(7)
    middle = AS_OF - timedelta(days=50)
    known = [p for p in polls if p.end_date <= middle]
    assert trend_average(polls, PRESIDENT, "PA", middle) == trend_average(known, PRESIDENT, "PA", middle)


def test_days_run_from_the_first_poll_and_say_when_they_are_stale():
    days = trend([poll(days_ago=60), poll("Pollster B", days_ago=5)], PRESIDENT, "PA", AS_OF)
    assert [d.as_of for d in days] == [AS_OF - timedelta(days=n) for n in range(60, -1, -1)]
    assert [days[i].status for i in (0, 30, 31, 60)] == ["too_few", "too_few", "stale", "too_few"]
    assert days[31].margin is None and days[31].newest_end_date == AS_OF - timedelta(days=60)


def test_overlapping_releases_of_a_tracking_poll_count_once():
    def tracker(ago: int) -> Poll:
        return poll(days_ago=ago, start_date=AS_OF - timedelta(days=ago + 6))

    daily = trend_average([tracker(n) for n in range(7)], PRESIDENT, "PA", AS_OF)
    assert daily == trend_average([tracker(0)], PRESIDENT, "PA", AS_OF)


def test_swapping_the_parties_mirrors_the_trend():
    polls, _, _ = moving_polls(9)
    a = fit_trend(polls, PRESIDENT, "PA", AS_OF)
    b = fit_trend([swap(p) for p in polls], PRESIDENT, "PA", AS_OF)
    for x, y in zip(a.days, b.days, strict=True):
        assert x.status == y.status
        if x.margin is not None:
            assert y.margin == pytest.approx(-x.margin, abs=1e-9) and y.sd == pytest.approx(x.sd)
    assert [h.effect for h in b.houses] == pytest.approx([-h.effect for h in a.houses], abs=1e-9)


def test_the_trend_works_for_approval():
    def approval(pollster: str, ago: int, yes: float) -> Poll:
        answers = (PollAnswer("Approve", yes), PollAnswer("Disapprove", 96 - yes))
        return poll(pollster, ago, place="US", question=Question.APPROVAL, subject="President A", answers=answers)

    polls = [approval(f"Pollster {x}", n * 9, 44 - n) for n in range(6) for x in "AB"]
    days = trend(polls, PRESIDENT, "US", AS_OF, question=Question.APPROVAL)
    assert days[0].margin < days[-1].margin < 0
