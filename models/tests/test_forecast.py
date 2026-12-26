from dataclasses import replace
from datetime import date

import numpy as np
import polars as pl
import pytest

from whitehall.common.artifacts import decode_draws, encode_draws
from whitehall.common.places import DISTRICTS, STATES, UNITS
from whitehall.common.results import national_margins, results_from_files
from whitehall.common.types import Environment, Lean, Office, PollAverage, PollStatus, PresidentialSims
from whitehall.forecast import covariance
from whitehall.forecast.combine import combine, shared_poll_sds, votes_before
from whitehall.forecast.president import draw, outcome, simulate
from whitehall.forecast.summary import seat_forecasts, tipping_points, totals

DAY = date(2028, 9, 1)
AT = {u: i for i, u in enumerate(UNITS)}


@pytest.fixture(scope="module")
def results() -> pl.DataFrame:
    return results_from_files().filter(pl.col("year") <= 2012)


@pytest.fixture(scope="module")
def votes(results) -> dict[str, float]:
    return votes_before(results, 2012)


@pytest.fixture(scope="module")
def leans(results) -> dict[str, Lean]:
    """2008's margins against the nation, as stand-in leans; districts lean apart from their state."""
    national = national_margins(results)[2008]
    rows = results.filter(pl.col("office") == "PRESIDENT", pl.col("year") == 2008).select("place", "margin").iter_rows()
    lean = {place: margin - national for place, margin in rows}
    apart = {"ME-01": 8, "ME-02": -8, "NE-01": 2, "NE-02": 15, "NE-03": -17}
    lean |= {d: lean[d[:2]] + apart[d] for d in DISTRICTS}
    return {p: Lean(p, x, 6.5 if p in DISTRICTS else 5.0, (2008,), "test") for p, x in lean.items()}


def environment(margin=1.0, sd=5.0) -> Environment:
    return Environment(DAY, date(2028, 11, 7), margin, sd, (), "test")


def poll(place, margin, sd=1.5, status=PollStatus.AVERAGE) -> PollAverage:
    return PollAverage(Office.PRESIDENT, place, DAY, status, margin, sd, 5, 4, DAY, "test")


def swapped(leans, env, polls):
    return (
        {p: replace(x, lean=-x.lean) for p, x in leans.items()},
        replace(env, margin=-env.margin),
        [replace(p, margin=None if p.margin is None else -p.margin) for p in polls],
    )


POLLS = [poll("WI", 4.0), poll("PA", -1.0), poll("US", 2.5, sd=1.0), poll("NE-02", 6.0, 3.0, PollStatus.TOO_FEW)]


# Demographics and the covariance


def test_demographics_cover_every_unit():
    raw = pl.read_csv(covariance.DEMOGRAPHICS)
    assert set(raw["place"]) == set(UNITS) and raw.null_count().sum_horizontal().item() == 0
    assert raw.drop("place").min_horizontal().min() >= 0 and raw.drop("place").max_horizontal().max() <= 100


def test_the_settings_are_what_the_tuning_years_say(results):
    fitted, size = covariance.fit_structure(results)
    chosen = covariance.STRUCTURE
    assert fitted.regional == pytest.approx(chosen.regional, abs=0.01)
    assert fitted.demographic == pytest.approx(chosen.demographic, abs=0.01)
    assert fitted.local == pytest.approx(chosen.local, abs=0.01)
    assert fitted.length == pytest.approx(chosen.length, abs=0.02)
    assert 5 < size < 12


def test_later_elections_cannot_reach_the_fit(results):
    invented = results.filter(pl.col("year") == 2012).with_columns(year=pl.lit(2016, pl.Int32), margin=pl.lit(50.0))
    assert covariance.fit_structure(pl.concat([results, invented])) == covariance.fit_structure(results)


def test_the_covariance_is_positive_definite_and_has_the_leans_sds(leans, votes):
    e = combine(leans, environment(), [], days_left=60, last_votes=votes)
    assert np.linalg.eigvalsh(e.prior_cov).min() > 0
    relative = e.prior_cov - 5.0**2
    np.testing.assert_allclose(np.sqrt(np.diag(relative))[:51], 5.0, rtol=1e-9)
    np.testing.assert_allclose(np.sqrt(np.diag(relative))[51:], 6.5, rtol=0.1)
    assert e.national_sd == pytest.approx(5.0) and e.national_mean == pytest.approx(1.0)


def test_neighbours_and_look_alikes_move_together(leans, votes):
    cov = combine(leans, environment(), [], days_left=60, last_votes=votes).prior_cov
    assert covariance.correlation(cov, "WI", "MI") > covariance.correlation(cov, "WI", "AL") + 0.1
    assert covariance.correlation(cov, "AL", "MS") > covariance.correlation(cov, "AL", "VT") + 0.1
    for district in DISTRICTS:
        assert covariance.correlation(cov, district[:2], district) > 0.8


def test_a_state_stays_near_the_average_of_its_districts(leans, votes):
    e = combine(leans, environment(), POLLS, days_left=60, last_votes=votes)
    sims = draw(e, seed=1)
    share = covariance.weights(votes)
    for state in ("ME", "NE"):
        at = [AT[d] for d in DISTRICTS if d[:2] == state]
        gap = sims.margins[:, AT[state]] - sims.margins[:, at] @ share[at]
        assert abs(gap.mean()) < 0.05 and gap.std() < covariance.TURNOUT_SD


# Combining


def test_without_polls_the_estimate_is_the_environment_plus_the_lean(leans, votes):
    nothing = [poll("WI", None, None, PollStatus.NONE), poll("MI", None, None, PollStatus.STALE)]
    e = combine(leans, environment(3.0), nothing, days_left=60, last_votes=votes)
    np.testing.assert_array_equal(e.mean, e.prior_mean)
    np.testing.assert_array_equal(e.cov, e.prior_cov)
    # 2008's own votes weight 2008's leans, so nothing needs recentring.
    assert e.mean[AT["WI"]] == pytest.approx(3.0 + leans["WI"].lean, abs=1e-6)


def test_wisconsin_polls_move_michigan_more_than_alabama(leans, votes):
    e = combine(leans, environment(), [poll("WI", 20.0)], days_left=30, last_votes=votes)
    moved = e.mean - e.prior_mean
    assert moved[AT["WI"]] > moved[AT["MI"]] > moved[AT["AL"]] > 0


def test_one_poll_by_hand(leans, votes):
    e = combine(leans, environment(), [poll("US", 11.0, sd=2.0)], days_left=0, last_votes=votes)
    # Prior variance 5^2 = 25; the poll's is its own 2^2 plus the 2.5^2 all national polls share = 10.25.
    pull = 25 / (25 + 10.25)
    assert e.national_mean == pytest.approx(1.0 + pull * 10.0)
    assert e.national_sd == pytest.approx(np.sqrt(25 * (1 - pull)))
    # A national poll moves every state by the same amount: it says nothing about who is moving.
    np.testing.assert_allclose(e.mean - e.prior_mean, pull * 10.0)


def test_better_and_closer_polls_pull_harder(leans, votes):
    def after(p, days):
        e = combine(leans, environment(), [p], days_left=days, last_votes=votes)
        return (e.mean - e.prior_mean)[AT["WI"]], e.sd[AT["WI"]]

    far, near = after(poll("WI", 20.0), 200), after(poll("WI", 20.0), 5)
    assert near[0] > far[0] and near[1] < far[1]
    rough = after(poll("WI", 20.0, sd=5.0), 5)
    assert near[0] > rough[0] and near[1] < rough[1]
    alone = after(poll("WI", 20.0, status=PollStatus.TOO_FEW), 5)
    assert alone == near, "a lone pollster's own bias is already in the average's sd"
    assert shared_poll_sds(0) == (2.5, 2.5) and shared_poll_sds(900) == shared_poll_sds(300)


def test_more_states_polled_means_a_narrower_range(leans, votes):
    one = combine(leans, environment(), [poll("WI", 2.0)], days_left=30, last_votes=votes)
    three = combine(leans, environment(), [poll(s, 2.0) for s in ("WI", "MI", "PA")], days_left=30, last_votes=votes)
    assert (three.sd <= one.sd + 1e-12).all() and three.sd[AT["MI"]] < one.sd[AT["MI"]]


def test_bad_inputs_are_refused(leans, votes):
    def run(polls=(), days=10, some=leans):
        return combine(some, environment(), polls, days_left=days, last_votes=votes)

    for kwargs in (
        {"polls": [poll("WI", 1.0), poll("WI", 2.0)]},
        {"polls": [poll("WI", None)]},
        {"polls": [poll("XX", 1.0)]},
        {"days": -1},
        {"some": {p: x for p, x in leans.items() if p != "ME-02"}},
    ):
        with pytest.raises(ValueError):
            run(**kwargs)


# The simulation


def test_same_seed_same_bytes(leans, votes):
    def run(seed):
        sims = simulate(leans, environment(), POLLS, seed=seed, days_left=60, last_votes=votes)
        return encode_draws(sims.margins, 0.01)

    assert run(7) == run(7) != run(8)


def test_swapping_the_parties_mirrors_everything(leans, votes):
    extra = dict.fromkeys(STATES, 2.0)
    kwargs = {"seed": 3, "days_left": 60, "last_votes": votes, "extra_sd": extra}
    a = simulate(leans, environment(), POLLS, shift={"PA": 1.5}, **kwargs)
    b = simulate(*swapped(leans, environment(), POLLS), shift={"PA": -1.5}, **kwargs)
    other = np.arange(10_000) ^ 1  # simulation 2k of one run is 2k+1 of the other
    np.testing.assert_array_equal(a.margins, -b.margins[other])
    np.testing.assert_array_equal(a.national, -b.national[other])
    np.testing.assert_array_equal(a.winner_d, ~b.winner_d[other])
    np.testing.assert_array_equal(a.electoral_votes_d, 538 - b.electoral_votes_d[other])

    x, y = totals(a), totals(b)
    assert x.win_probability_d == pytest.approx(y.win_probability_r, abs=1e-12)
    assert (x.tie_probability, x.d_wins_popular_vote_only) == (y.tie_probability, y.r_wins_popular_vote_only)
    assert x.tipping_point == y.tipping_point
    assert x.electoral_votes_d_histogram == {538 - v: n for v, n in y.electoral_votes_d_histogram.items()}
    for f, g in zip(seat_forecasts(a), seat_forecasts(b), strict=True):
        assert (f.mean, f.low, f.high) == pytest.approx((-g.mean, -g.high, -g.low))
        assert f.win_probability_d == pytest.approx(1 - g.win_probability_d)


def test_the_draws_have_the_estimates_mean_and_sd(leans, votes):
    e = combine(leans, environment(), POLLS, days_left=60, last_votes=votes)
    sims = draw(e, seed=5, n_sims=200_000)
    np.testing.assert_allclose(sims.margins.mean(axis=0), e.mean, atol=0.05)
    np.testing.assert_allclose(sims.margins.std(axis=0), e.sd, rtol=0.03)
    assert sims.national.std() == pytest.approx(e.national_sd, rel=0.03)
    assert np.corrcoef(sims.margins[:, AT["WI"]], sims.margins[:, AT["MI"]])[0, 1] == pytest.approx(
        covariance.correlation(e.cov, "WI", "MI"), abs=0.03
    )
    # Misses past three sd happen in 0.27% of normal draws.
    assert (np.abs(sims.national - e.national_mean) > 3 * e.national_sd).mean() > 0.006


def test_no_uncertainty_gives_one_map(leans, votes):
    certain = {p: replace(x, sd=0.0) for p, x in leans.items()}
    sims = simulate(certain, environment(7.3, sd=0.0), [], seed=1, n_sims=100, days_left=0, last_votes=votes)
    assert (sims.margins == sims.margins[0]).all()
    won = {u for u in STATES if sims.margins[0, AT[u]] > 0}
    assert won == {s for s in STATES if leans[s].lean + 7.3 > 0}
    assert totals(sims).win_probability_d == 1.0


def test_separate_coin_flips_would_look_too_sure(leans, votes):
    e = combine(leans, environment(4.0), [], days_left=60, last_votes=votes)
    linked = draw(e, seed=2)
    alone = np.random.default_rng(2).normal(e.mean, e.sd, (10_000, len(UNITS)))
    assert abs(outcome(alone)[1].mean() - 0.5) > abs(linked.winner_d.mean() - 0.5) + 0.05


def test_a_nominees_shift_and_doubt(leans, votes):
    e = combine(leans, environment(), [], days_left=60, last_votes=votes)
    plain = draw(e, seed=4)
    shifted = draw(e, seed=4, shift={"ME": 2.0, "ME-02": 3.0})
    moved = shifted.margins - plain.margins
    np.testing.assert_allclose(
        moved[:, [AT["ME"], AT["ME-01"], AT["ME-02"], AT["PA"]]].mean(axis=0), [2, 2, 3, 0], atol=0.001
    )
    doubtful = draw(e, seed=4, extra_sd=dict.fromkeys(STATES, 4.0))
    assert doubtful.national.std() == pytest.approx(np.hypot(e.national_sd, 4.0), rel=0.05)


# The summary and the browser's file


def by_hand(*maps: dict[str, float], default=-10.0) -> PresidentialSims:
    margins = np.full((len(maps), len(UNITS)), default)
    for row, wins in zip(margins, maps, strict=True):
        for unit, margin in wins.items():
            row[AT[unit]] = margin
    votes_d, winner_d = outcome(margins)
    return PresidentialSims(UNITS, margins, margins.mean(axis=1), 0, winner_d, votes_d)


TIED = ["CA", "TX", "FL", "NY", "IL", "PA", "OH", "GA", "MI", "NC", "ME-01"]  # 54+40+30+28+19+19+17+16+15+16+1
TIED_REST = ["AZ", "ME"]  # + 11 + 2 = 268, then one more district makes 269


def test_a_tie_goes_each_way_equally_often():
    tie = dict.fromkeys([*TIED, *TIED_REST, "NE-02"], 5.0)
    sims = by_hand(tie, tie)
    assert sims.electoral_votes_d.tolist() == [269, 269] and sims.winner_d.tolist() == [True, False]
    assert totals(sims).tie_probability == 1.0 and totals(sims).tipping_point == {}


def test_tipping_point_by_hand():
    win = {u: 20.0 - i for i, u in enumerate([*TIED, *TIED_REST])}  # 268 votes, each lead smaller than the last
    sims = by_hand(win | {"NE-02": 3.0, "ME-02": 2.0, "NV": 1.0}, win)
    # 268 + NE-02 = 269, + ME-02 = 270.
    assert sims.electoral_votes_d.tolist() == [276, 268]
    tips = tipping_points(sims)
    assert tips["ME-02"] == 0.5 and sum(tips.values()) == 1.0


def test_totals_add_up(leans, votes):
    sims = simulate(leans, environment(), POLLS, seed=6, days_left=60, last_votes=votes)
    t = totals(sims)
    assert t.win_probability_d + t.win_probability_r == 1
    assert sum(t.tipping_point.values()) == pytest.approx(1 - t.tie_probability)
    assert sum(t.electoral_votes_d_histogram.values()) == t.simulations == 10_000
    assert all(f.low < f.mean < f.high for f in seat_forecasts(sims))


def test_the_browsers_file_gives_the_same_winners(leans, votes):
    sims = simulate(leans, environment(), POLLS, seed=6, days_left=60, last_votes=votes)
    sims.margins[0, :4] = [0.01, -0.01, 0.049, -0.049]
    votes_d, winner_d = outcome(sims.margins)
    decoded = decode_draws(encode_draws(sims.margins, 0.1), len(UNITS), 0.1)
    np.testing.assert_allclose(decoded[0, :4], [0.1, -0.1, 0.1, -0.1])
    np.testing.assert_array_equal(decoded > 0, sims.margins > 0)
    np.testing.assert_array_equal(outcome(decoded)[0], votes_d)
    np.testing.assert_array_equal(outcome(decoded)[1], winner_d)
    assert np.abs(decoded - sims.margins).max() <= 0.1


def test_a_districts_votes_come_from_their_own_table(votes, leans):
    known = votes_before(results_from_files(), 2028)
    assert known["ME-01"] > known["ME-02"] > 0, "district 1 casts more votes, so equal weights would move both"
    flat = {u: Lean(u, lean.lean, lean.sd, lean.elections, lean.method) for u, lean in leans.items()}
    after = combine(flat, environment(), [], days_left=30, last_votes=votes)
    for state, districts in (("ME", ("ME-01", "ME-02")), ("NE", ("NE-01", "NE-02", "NE-03"))):
        shares = np.array([votes[d] for d in districts]) / sum(votes[d] for d in districts)
        assert shares @ [after.mean[AT[d]] for d in districts] == pytest.approx(after.mean[AT[state]])
