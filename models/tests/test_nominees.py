"""Model 6: nominee effects, on made-up nominees A, B, C (Democrats) and X, Y (Republicans)."""

from dataclasses import replace
from datetime import date, timedelta

import numpy as np
import pytest

from whitehall.common.places import UNITS
from whitehall.common.types import Evidence, Office
from whitehall.forecast.combine import Estimate
from whitehall.forecast.president import draw
from whitehall.nominees.model import EffectSettings, FieldMember, effects, matchup_shift
from whitehall.polls.types import Poll, PollAnswer, Question

AS_OF = date(2028, 3, 1)
HOME = {"PA": (3.0, 2.0), "OH": (3.0, 2.0), "ME": (5.0, 2.0)}
FIELD = [
    FieldMember("a", "D", "PA"),
    FieldMember("b", "D"),
    FieldMember("c", "D"),
    FieldMember("x", "R", "OH"),
    FieldMember("y", "R"),
]
START_SD = EffectSettings().effect_sd


def ask(d: str, r: str, margin: float, survey=("Pollster 1", 3), place="US", **changes) -> Poll:
    """One question of a survey: `d` against `r`, with this two-party margin."""
    pollster, days_ago = survey
    base = Poll(
        id=f"{pollster}/{days_ago}/{place}/{d}{r}",
        pollster=pollster,
        start_date=AS_OF - timedelta(days=days_ago + 2),
        end_date=AS_OF - timedelta(days=days_ago),
        sample_size=1000,
        population="RV",
        is_internal=False,
        partisan=None,
        office=Office.PRESIDENT,
        place=place,
        answers=(
            PollAnswer(f"Candidate {d}", 45 + 0.45 * margin, "DEM", None if d == "generic" else d),
            PollAnswer(f"Candidate {r}", 45 - 0.45 * margin, "REP", None if r == "generic" else r),
        ),
    )
    return replace(base, **changes)


def fit(polls, **options):
    return {e.candidate_key: e for e in effects(polls, FIELD, HOME, as_of=AS_OF, **options)}


def surveys(n: int, pollsters: int = 5):
    return [(f"Pollster {i % pollsters}", 5 + 7 * i) for i in range(n)]


def test_without_polls_everyone_is_zero_and_unpublished():
    for e in fit([]).values():
        assert (e.effect, e.sd, e.evidence, e.polls, e.pollsters) == (0, START_SD, Evidence.NONE, 0, 0)
        assert not e.published
    assert fit([])["a"].home_state_effect == 3 and fit([])["b"].home_state_effect == 0


def test_only_a_shared_opponent_in_one_survey_is_evidence():
    # Different surveys, however far apart their answers are.
    apart = [ask("a", "x", 12), ask("b", "x", -12, ("Pollster 2", 3))]
    # One survey, but no opponent in common.
    unlinked = [ask("a", "x", 12), ask("b", "y", -12)]
    # One matchup says how the race stands, not how the nominee compares.
    alone = [ask("a", "x", 12)]
    for polls in (apart, unlinked, alone):
        assert all(e.evidence == Evidence.NONE and e.effect == 0 for e in fit(polls).values())


def test_a_comparison_moves_both_nominees_and_not_the_opponent():
    got = fit([ask("a", "x", 4), ask("b", "x", -4)])
    assert got["a"].effect > 0 and got["a"].effect == pytest.approx(-got["b"].effect, abs=1e-6)
    assert (got["a"].evidence, got["a"].polls, got["a"].pollsters) == (Evidence.THIN, 1, 1)
    assert got["x"].effect == 0 and got["x"].evidence == Evidence.NONE
    # The survey's own level (its lean, the national mood) says nothing about anybody.
    shifted = fit([ask("a", "x", 14), ask("b", "x", 6)])
    assert shifted["a"].effect == pytest.approx(got["a"].effect, abs=0.05)


def test_effects_grow_only_as_polls_accumulate():
    sizes = [fit([p for s in surveys(n) for p in (ask("a", "x", 3, s), ask("b", "x", -3, s))])["a"] for n in (1, 3, 10)]
    assert 0 < sizes[0].effect < sizes[1].effect < sizes[2].effect < 3
    assert sizes[0].effect < 1
    assert START_SD > sizes[0].sd > sizes[1].sd > sizes[2].sd
    assert [e.evidence for e in sizes] == [Evidence.THIN, Evidence.THIN, Evidence.GOOD]


def test_one_pollster_repeating_itself_is_worth_less_than_several():
    def after(pollsters: int):
        return fit([p for s in surveys(10, pollsters) for p in (ask("a", "x", 3, s), ask("b", "x", -3, s))])["a"]

    assert after(1).effect < after(5).effect and after(1).sd > after(5).sd
    assert after(1).evidence == Evidence.THIN


def test_asking_more_matchups_of_the_same_people_is_not_more_people():
    one = fit([ask("a", "x", 3), ask("b", "x", -3)])["a"]
    # The second opponent repeats the comparison with the same respondents.
    two = fit([ask("a", "x", 3), ask("b", "x", -3), ask("a", "y", 3), ask("b", "y", -3)])["a"]
    # Two surveys by different pollsters add more than the second opponent did.
    fresh = fit([p for s in surveys(2) for p in (ask("a", "x", 3, s), ask("b", "x", -3, s))])["a"]
    assert one.effect < two.effect < fresh.effect
    assert two.polls == 1


def test_an_unnamed_nominee_is_a_fixed_point():
    generic = PollAnswer("the Democratic candidate", 45 - 0.45 * 4, "DEM")
    unnamed = ask("generic", "x", -4)
    unnamed = replace(unnamed, answers=(generic, unnamed.answers[1]))
    against_generic = fit([ask("a", "x", 4), unnamed])["a"]
    against_b = fit([ask("a", "x", 4), ask("b", "x", -4)])["a"]
    assert against_generic.effect > against_b.effect


def test_primaries_internals_old_and_later_polls_are_not_evidence():
    pair = [ask("a", "x", 6), ask("b", "x", -6)]
    for change in (
        {"question": Question.PRIMARY},
        {"is_internal": True},
        {"office": Office.SENATE},
        {"start_date": None, "end_date": AS_OF - timedelta(days=400)},
        {"end_date": AS_OF + timedelta(days=1)},
    ):
        assert fit([replace(p, **change) for p in pair])["a"].evidence == Evidence.NONE


def test_one_survey_reported_for_two_populations_counts_once():
    pair = [ask("a", "x", 6), ask("b", "x", -6)]
    likely = [replace(p, id=p.id + "LV", population="LV") for p in pair]
    assert fit(pair + likely) == fit(likely)


def test_a_home_state_poll_does_not_pass_the_home_bonus_off_as_an_effect():
    # A is ahead of B by exactly the home bonus in A's own state.
    at_home = fit([ask("a", "x", 3, place="PA"), ask("b", "x", 0, place="PA")])["a"]
    elsewhere = fit([ask("a", "x", 3, place="MI"), ask("b", "x", 0, place="MI")])["a"]
    assert at_home.effect == pytest.approx(0, abs=0.02) and elsewhere.effect > 0.3


def test_other_spellings_of_a_person_are_the_same_person():
    field = [replace(FIELD[0], also_known_as=("P00000001", "name:candidate a")), *FIELD[1:]]
    pair = [ask("P00000001", "x", 4), ask("b", "x", -4)]
    by_name = ask("a", "x", 4)
    by_name = replace(by_name, answers=(by_name.answers[0]._replace(candidate_key=None), by_name.answers[1]))
    expected = fit([ask("a", "x", 4), ask("b", "x", -4)])["a"]
    for polls in (pair, [by_name, pair[1]]):
        assert effects(polls, field, HOME, as_of=AS_OF)[0].effect == pytest.approx(expected.effect)


def made_up_season(seed: int, n: int = 25) -> tuple[list[Poll], dict[str, float]]:
    """Surveys drawn from the model's own assumptions, with the true effects."""
    s, rng = EffectSettings(), np.random.default_rng(seed)
    true = {k: rng.normal(0, s.effect_sd) for k in "abcxy"}
    quirk = {(p, k): rng.normal(0, s.pollster_sd) for p in range(6) for k in "abcxy"}
    sampling = 100 * np.sqrt(s.design_effect / 900)
    out = []
    for i in range(n):
        p = i % 6
        level = rng.normal(0, 5) + rng.normal(0, sampling * np.sqrt(s.shared_answers))
        for d in rng.permutation(list("abc"))[: rng.integers(2, 4)]:
            for r in "xy"[: rng.integers(1, 3)]:
                noise = rng.normal(0, sampling * np.sqrt(1 - s.shared_answers))
                margin = level + true[d] + quirk[p, d] - true[r] - quirk[p, r] + noise
                out.append(ask(str(d), r, margin, (f"Pollster {p}", 5 + 7 * i)))
    return out, true


def test_known_effects_are_recovered_and_the_ranges_are_honest():
    found, truth, inside = [], [], []
    for seed in range(80):
        polls, true = made_up_season(seed)
        for key, e in fit(polls).items():
            if e.evidence == Evidence.GOOD:
                found.append(e.effect)
                truth.append(true[key])
                inside.append(abs(e.effect - true[key]) < 1.2816 * e.sd)
    assert np.corrcoef(found, truth)[0, 1] > 0.6
    assert 0.74 < np.mean(inside) < 0.86
    assert np.std(found) < np.std(truth)


def test_swapping_the_parties_gives_everyone_the_same_effect():
    polls, _ = made_up_season(4)
    other = {"DEM": "REP", "REP": "DEM"}
    swapped = [replace(p, answers=tuple(a._replace(party=other[a.party]) for a in p.answers)) for p in polls]
    field = [replace(m, party="R" if m.party == "D" else "D") for m in FIELD]
    a, b = fit(polls), {e.candidate_key: e for e in effects(swapped, field, HOME, as_of=AS_OF)}
    for key, e in a.items():
        assert b[key].effect == pytest.approx(e.effect, abs=1e-6) and b[key].sd == pytest.approx(e.sd)
        assert (b[key].evidence, b[key].polls) == (e.evidence, e.polls)
    shift, sd = matchup_shift(a.values(), "a", "x", use_unpublished=True)
    mirror, mirror_sd = matchup_shift(b.values(), "x", "a", use_unpublished=True)
    assert mirror == pytest.approx({u: -v for u, v in shift.items()}, abs=1e-6)
    assert mirror_sd == pytest.approx(sd)


# --- the matchup ----------------------------------------------------------------------------------------------------


def test_generic_nominees_change_nothing():
    shift, sd = matchup_shift(fit([]).values(), None, None)
    assert shift == sd == dict.fromkeys(UNITS, 0.0)


def test_an_unpublished_effect_is_zero_with_a_wider_range():
    got = fit([p for s in surveys(10) for p in (ask("b", "x", 3, s), ask("c", "x", -3, s))])
    shift, sd = matchup_shift(got.values(), "b", None)
    assert set(shift.values()) == {0.0} and set(sd.values()) == {START_SD}
    used, narrower = matchup_shift(got.values(), "b", None, use_unpublished=True)
    assert set(used.values()) == {got["b"].effect} and max(narrower.values()) < START_SD
    published = effects([], FIELD, HOME, as_of=AS_OF, publish=True)
    assert not any(e.published for e in published)  # nothing to publish without a comparison


def test_the_home_bonus_applies_at_home_only_and_the_parties_pull_apart():
    shift, sd = matchup_shift(fit([]).values(), "a", "x", home_effects=HOME)
    assert (shift["PA"], shift["OH"], shift["MI"]) == (3, -3, 0)
    assert sd["PA"] == pytest.approx(np.sqrt(2 * START_SD**2 + 4))
    assert sd["MI"] == pytest.approx(np.sqrt(2) * START_SD)
    districts, _ = matchup_shift(
        effects([], [FieldMember("m", "D", "ME")], HOME, as_of=AS_OF), "m", None, ("ME-02", "NH")
    )
    assert districts == {"ME-02": 5, "NH": 0}  # a smaller state, a bigger bonus


def test_the_simulation_takes_a_matchup_as_it_comes():
    n = len(UNITS)
    even = Estimate(UNITS, np.zeros(n), np.eye(n), np.eye(n), np.zeros(n), np.eye(n), np.full(n, 1 / n), ())
    shift, sd = matchup_shift(fit([]).values(), "a", "x", home_effects=HOME)
    margins = draw(even, seed=1, n_sims=2000, shift=shift, extra_sd=sd).margins.mean(axis=0)
    assert margins[UNITS.index("PA")] == pytest.approx(3, abs=1e-6), "mirrored pairs cancel every error"


def test_someone_outside_the_field_is_an_error():
    with pytest.raises(KeyError):
        matchup_shift(fit([]).values(), "x", None)
    with pytest.raises(ValueError, match="two major parties"):
        effects([], [FieldMember("z", "I")], HOME, as_of=AS_OF)
