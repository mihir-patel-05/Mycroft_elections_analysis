import re
from dataclasses import replace
from datetime import date

import numpy as np
import polars as pl
import pytest

from whitehall.common.places import DISTRICTS, UNITS
from whitehall.common.results import REPO, national_margins, results_from_files, swap_parties
from whitehall.common.types import Environment, Lean, Office, PresidentialSims
from whitehall.congress import house, senate
from whitehall.congress.backtest import backtest_inputs, midterm_national, midterm_sims
from whitehall.congress.chamber import count
from whitehall.congress.features import History, Seat, house_national, races, senate_class
from whitehall.congress.lines import LINES_CHECKED_FROM, NEW_LINES, REDREW_FOR_2026, same_lines
from whitehall.congress.model import SeatSims, forecasts
from whitehall.congress.names import same_person
from whitehall.congress.tables import Tables, election_day
from whitehall.forecast.combine import votes_before
from whitehall.forecast.president import simulate

SEATS_TS = REPO / "CODE" / "src" / "features" / "whitehall" / "seats2028.ts"
LINES_TS = REPO / "backend" / "src" / "features" / "history" / "redistricting.ts"
OTHER = np.arange(10_000) ^ 1  # simulation 2k of one run is 2k+1 of the other


@pytest.fixture(scope="module")
def results() -> pl.DataFrame:
    return results_from_files()


@pytest.fixture(scope="module")
def tables() -> Tables:
    return Tables.load()


@pytest.fixture(scope="module")
def with_2026(results) -> pl.DataFrame:
    """A made-up 2026: every House race as in 2024, and Florida's and Ohio's Senate specials. The real one is only in
    the database."""
    again = results.filter(pl.col("office") == "HOUSE", pl.col("year") == 2024)
    rubio = results.filter(pl.col("office") == "SENATE", pl.col("year") == 2022, pl.col("place") == "FL")
    florida = rubio.with_columns(name_d=pl.lit("A DEMOCRAT"), name_r=pl.lit("ASHLEY MOODY"), special=pl.lit(True))
    ohio = swap_parties(florida).with_columns(
        name_d=pl.lit("SHERROD BROWN"), name_r=pl.lit("JON HUSTED"), place=pl.lit("OH"), state=pl.lit("OH")
    )
    return pl.concat([results, pl.concat([again, florida, ohio]).with_columns(pl.lit(2026, pl.Int32).alias("year"))])


def president(results: pl.DataFrame, sign: int = 1) -> PresidentialSims:
    """Real draws for a made-up 2028: 2024's leans, and a country at D+2 (or R+2)."""
    nation = national_margins(results)[2024]
    last = results.filter(pl.col("office") == "PRESIDENT", pl.col("year") == 2024)
    lean = {place: m - nation for place, m in last.select("place", "margin").iter_rows()}
    lean |= {d: lean[d[:2]] for d in DISTRICTS}
    leans = {u: Lean(u, lean[u], 5.0, (2024,), "test") for u in UNITS}
    env = Environment(date(2028, 1, 1), election_day(2028), 2.0 * sign, 5.0, (), "test")
    return simulate(leans, env, [], seed=5, days_left=300, last_votes=votes_before(results, 2028))


@pytest.fixture(scope="module")
def sims(results) -> PresidentialSims:
    return president(results)


def seat(place="PA", holder="D", **changes) -> Seat:
    base = Seat(
        Office.SENATE, place, False, f"{place}-3", holder, None, "retiring", False, 0.0, 0, 0.0, "past_margin"
    )  # fmt: skip
    return replace(base, **changes)


# The committed tables


def test_the_2028_seats_are_the_sites(tables):
    text = SEATS_TS.read_text()
    found = re.findall(r'^  ([A-Z]{2}): \{ holder: "([DR])", senator: "([^"]+)"(.*)\},?$', text, re.M)
    site = {state: (holder, name, "retiring:" in rest, "special: true" in rest) for state, holder, name, rest in found}
    ours = {s.state: (s.holder, s.incumbent, s.running == "retiring", s.special) for s in tables.senate_2028}
    # The site names Tennessee's outgoing senator and notes that her appointed successor isn't named yet.
    assert ours.pop("TN") == ("R", None, False, True)
    assert site.pop("TN") == ("R", "Marsha Blackburn", False, True)
    assert ours == site
    assert len(ours) == 34
    not_up = re.search(r"SENATE_NOT_UP_2028: Record<Side, number> = \{ D: (\d+), R: (\d+) \}", text)
    assert {"D": int(not_up[1]), "R": int(not_up[2])} == senate.NOT_UP_2028
    assert len(tables.senate_2028) + sum(senate.NOT_UP_2028.values()) == 100


def test_lines_match_the_typescript():
    text = LINES_TS.read_text()
    block = text[text.index("const NEW_LINES") : text.index("LINES_CHECKED_FROM")]
    theirs = []
    for year, states in re.findall(r"\{ year: (\d+), states: (.+?) \}", block):
        if states == "REDREW_FOR_2026":
            theirs.append((int(year), REDREW_FOR_2026))
        else:
            theirs.append((int(year), None if states == "'all'" else tuple(re.findall(r"[A-Z]{2}", states))))
    assert tuple(theirs) == NEW_LINES
    assert tuple(re.findall(r"'([A-Z]{2})'", re.search(r"REDREW_FOR_2026 = \[(.+?)\]", text)[1])) == REDREW_FOR_2026
    assert int(re.search(r"LINES_CHECKED_FROM = (\d+)", text)[1]) == LINES_CHECKED_FROM


def test_same_lines():
    assert same_lines("PA", 2022, 2024) and same_lines("PA", 2024, 2022)
    assert not same_lines("NC", 2022, 2024)
    assert not same_lines("TX", 2024, 2026)
    assert not same_lines("PA", 2010, 2012)
    assert not same_lines("PA", 1998, 2000)  # never checked
    assert same_lines("WY", 1998, 2028, at_large=True)


# Who held a seat, and who won it


@pytest.mark.parametrize(
    ("ballot", "last", "given", "same"),
    [
        ("BOB CASEY JR", "Casey", "Robert P.", True),
        ("CATHERINE CORTEZ MASTO", "Cortez Masto", "Catherine Marie", True),
        ("WYDEN RON", "Wyden", "Ron", True),
        ("LLOYD DOGETT", "Doggett", "Lloyd A.", True),
        ("MARY BONO", "Bono Mack", "Mary Whitaker", True),
        ("MARK R. WARNER", "Warner", "John W.", False),
        ("KENDRICK B MEEK", "Meek", "Carrie", False),
        ("ROSS SPANO", "Ross", "Dennis A.", False),
        (None, "Casey", "Robert", False),
    ],
)
def test_names(ballot, last, given, same):
    assert same_person(ballot, last, given) is same


def test_senate_classes():
    assert [senate_class(y) for y in (2018, 2020, 2022, 2024, 2028)] == [1, 2, 3, 1, 3]


def test_incumbents_we_can_check(results, tables):
    history = History(results, Office.SENATE, tables)
    at = {(r.seat, r.year): history.incumbent_side(r) for r in history.races}
    assert at[("PA-3", 2004)] == (-1, True)  # Specter
    assert at[("PA-3", 2010)][0] == 0  # Specter, now a Democrat, lost the primary
    assert at[("GA-3", 2020)] == (-1, False)  # Loeffler, appointed
    assert at[("GA-3", 2022)] == (1, True)  # Warnock
    assert at[("CT-1", 2006)] == (1, True)  # Lieberman, running as an independent
    assert at[("AK-3", 2010)] == (-1, True)  # Murkowski, by write-in
    assert at[("ME-1", 2018)] == (1, True)  # King
    assert at[("CA-1", 1992)] == (-1, False)  # Seymour, appointed, in the special


def test_winners_agree_with_who_then_served(results, tables):
    """A race whose winner we get from votes alone, against the table of who served."""
    for office, first in ((Office.SENATE, 1976), (Office.HOUSE, 2002)):
        for race in races(results, office, tables):
            served = tables.holder_on(race.seat, date(race.year + 1, 2, 1))
            if race.year >= first and served and served.caucus:
                assert race.winner == served.caucus, race


def test_independents_count_with_their_caucus_and_are_not_fitted(results, tables):
    by = {(r.seat, r.year): r for r in races(results, Office.SENATE, tables)}
    vermont = by[("VT-1", 2012)]
    assert (vermont.winner, vermont.left_out) == ("D", "independent winner")
    assert vermont.margin == pytest.approx(100 * (207848 - 72898) / (207848 + 72898))
    alaska = by[("AK-3", 2010)]
    assert alaska.winner == "R" and alaska.margin < 0
    assert by[("KS-2", 2014)].margin is None  # a losing independent sits with nobody


def test_races_left_out_of_the_fit(results, tables):
    by = {(r.seat, r.year): r for r in races(results, Office.SENATE, tables)}
    assert by[("LA-3", 2022)].left_out == "open primary"
    assert by[("AK-3", 2022)].left_out == "ranked choice"
    assert by[("WY-2", 1978)].left_out == "no two-party margin"  # the file has the two votes the wrong way round
    assert by[("WY-2", 1978)].winner == "R"
    left_out = senate.fit(results, 2016, tables).left_out
    assert left_out["independent winner"] == 6 and left_out["no two-party margin"] > 20


# Only the past


def test_nothing_after_the_target_year_is_used(results, tables):
    changed = results.with_columns(
        pl.when(pl.col("year") >= 2012).then(-pl.col("margin")).otherwise(pl.col("margin")).alias("margin"),
        *(pl.when(pl.col("year") >= 2012).then(1000).otherwise(pl.col(c)).alias(c) for c in ("votes_d", "votes_r")),
    )
    for office, module in ((Office.SENATE, senate), (Office.HOUSE, house)):
        assert module.fit(results, 2012, tables) == module.fit(changed, 2012, tables)
        now, then = (backtest_inputs(r, 2012, office, tables) for r in (results, changed))
        assert now.seats == then.seats and now.not_up == then.not_up


@pytest.mark.parametrize("year", range(1978, 2025, 2))
def test_every_past_senate_adds_up_to_100(results, tables, year):
    past = backtest_inputs(results, year, Office.SENATE, tables)
    assert len(past.seats) + sum(past.not_up.values()) == 100
    assert None not in past.winners


def test_a_midterm_goes_against_the_president(results, tables):
    mean, sd = midterm_national(results, 2014, tables)
    assert mean < 0 < sd
    sims = midterm_sims(results, 2014, seed=1, tables=tables)
    assert sims.winner_d.all()
    past = backtest_inputs(results, 2014, Office.SENATE, tables)
    drawn = senate.simulate(sims, senate.fit(results, 2014, tables), past.seats, 1)
    np.testing.assert_array_equal(drawn.national, sims.national)
    assert count(drawn, past.not_up, sims.winner_d).status == "forecast"


# The draws


def test_the_senate_adds_up_and_moves_with_the_president(results, sims):
    model = senate.fit(results)
    drawn = senate.simulate(sims, model, senate.seats_2028(results), seed=9)
    assert drawn.margins.shape == (10_000, 35)
    total = senate.control(drawn, sims)
    assert total.control_probability_d + total.control_probability_r == pytest.approx(1)
    assert sum(total.distribution.values()) == pytest.approx(1)
    assert min(total.distribution) >= 40 and max(total.distribution) <= 75
    assert np.corrcoef(sims.national, total.seats_d)[0, 1] > 0.2
    for j, s in enumerate(drawn.seats):
        assert np.corrcoef(sims.margins[:, UNITS.index(s.state)], drawn.margins[:, j])[0, 1] > 0.1
    for f in forecasts(drawn):
        assert f.status == "forecast" and f.low < f.mean < f.high
    again = senate.simulate(sims, model, senate.seats_2028(results), seed=9)
    np.testing.assert_array_equal(drawn.margins, again.margins)


def test_a_result_we_do_not_hold_is_said(results):
    seats = {s.place: s for s in senate.seats_2028(results)}
    assert seats["OH"].past is None and "Sherrod Brown won this seat after 2022" in seats["OH"].reason
    assert seats["CT"].past is None and "2016" in seats["CT"].reason  # the files have no Connecticut 2022
    assert seats["PA"].past is not None and seats["PA"].reason is None


def test_the_2026_specials_are_the_seats_last_race(with_2026):
    seats = {s.place: s for s in senate.seats_2028(with_2026)}
    for state in ("FL", "OH"):  # Moody and Husted, both appointed Republicans, were on the ballot
        assert seats[state].reason is None and seats[state].past is not None
        assert seats[state].past_incumbent == -1
    assert seats["OH"].last_margin > 0 > seats["FL"].last_margin


def test_swapping_the_parties_mirrors_the_senate_and_the_house(with_2026, tables, sims):
    other, other_tables = swap_parties(with_2026), tables.swap()
    other_sims = president(other, sign=-1)
    np.testing.assert_allclose(sims.margins, -other_sims.margins[OTHER], atol=1e-9)
    for module in (senate, house):
        drawn = []
        for frame, t, s in ((with_2026, tables, sims), (other, other_tables, other_sims)):
            drawn.append(module.simulate(s, module.fit(frame, 2028, t), module.seats_2028(frame, t), seed=4))
        a, b = drawn
        np.testing.assert_allclose(a.margins, -b.margins[OTHER], atol=1e-6)
        for f, g in zip(forecasts(a), forecasts(b), strict=True):
            assert f.status == g.status
            if f.mean is not None:
                assert (f.mean, f.low, f.high) == pytest.approx((-g.mean, -g.high, -g.low))
                assert f.win_probability_d == pytest.approx(1 - g.win_probability_d)
    a, b = (
        senate.control(senate.simulate(s, senate.fit(f, 2028, t), senate.seats_2028(f, t), 4), s, n)
        for f, t, s, n in (
            (with_2026, tables, sims, {"D": 40, "R": 25}),
            (other, other_tables, other_sims, {"D": 25, "R": 40}),
        )
    )
    assert a.control_probability_d == pytest.approx(b.control_probability_r)
    assert a.distribution == {100 - d: p for d, p in b.distribution.items()}


def test_an_even_split_goes_to_the_vice_presidents_party(sims):
    # 50-50 in every simulation: 10 of these 35 seats are Democratic, and 40 more aren't up.
    margins = np.tile(np.where(np.arange(35) < 10, 5.0, -5.0), (10_000, 1))
    split = SeatSims(Office.SENATE, tuple(seat() for _ in range(35)), margins, sims.national, 1)
    for winner in (True, False):
        total = senate.control(split, replace(sims, winner_d=np.full(10_000, winner)))
        assert total.tie_probability == 1
        assert total.control_probability_d == float(winner)
    with pytest.raises(ValueError, match="even split"):
        count(split, senate.NOT_UP_2028)


def test_unknown_plans_are_between_running_and_retiring(results, sims):
    model = senate.fit(results)
    seats = [seat(running=r, elected=True) for r in ("running", "unknown", "retiring")]
    running, unknown, retiring = senate.simulate(sims, model, seats, 3).margins.mean(axis=0)
    assert running > unknown > retiring
    assert 0.5 < model.runs_again < 1


# The House


def test_without_2026_the_house_says_so(results, sims):
    seats = house.seats_2028(results)
    covered = house.coverage(seats)
    assert (covered.forecast, covered.insufficient) == (0, 435)
    drawn = house.simulate(sims, house.fit(results), seats, 1)
    for f in forecasts(drawn):
        assert f.status == "insufficient_data" and f.reason == "We don't have this district's 2026 result."
        assert (f.mean, f.low, f.high, f.win_probability_d) == (None, None, None, None)
    total = house.control(drawn)
    assert total.status == "not_available" and total.control_probability_d is None and total.distribution is None
    assert "435 of 435" in total.reason


def test_with_2026_the_house_is_whole_and_experimental(with_2026, sims):
    seats = house.seats_2028(with_2026)
    assert len(seats) == len({s.place for s in seats}) == 435
    assert house.coverage(seats).forecast == 435
    drawn = house.simulate(sims, house.fit(with_2026), seats, 1)
    total = house.control(drawn)
    assert drawn.experimental and total.experimental and total.status == "forecast"
    assert min(total.distribution) >= 0 and max(total.distribution) <= 435
    assert np.corrcoef(sims.national, total.seats_d)[0, 1] > 0.2


def test_one_missing_district_leaves_no_total(with_2026, sims):
    gone = with_2026.filter(~((pl.col("place") == "PA-07") & (pl.col("year") == 2026)))
    seats = house.seats_2028(gone)
    missing = [(s.place, s.reason) for s in seats if s.evidence == "none"]
    assert len(seats) == 435 and missing == [("PA-07", "We don't have this district's 2026 result.")]
    total = house.control(house.simulate(sims, house.fit(gone), seats, 1))
    assert (total.status, total.seats_forecast, total.seats_missing) == ("not_available", 434, 1)


def test_a_house_of_another_size_has_no_total(with_2026, sims):
    drawn = house.simulate(sims, house.fit(with_2026), house.seats_2028(with_2026)[:433], 1)
    total = house.control(drawn)
    assert total.status == "not_available" and total.control_probability_d is None and "433" in total.reason


def test_new_lines_are_not_guessed(results, tables):
    past = backtest_inputs(results, 2024, Office.HOUSE, tables)
    carolina = [s for s in past.seats if s.state == "NC"]
    assert len(carolina) == 14 and all(
        s.evidence == "none" and "lines changed after 2022" in s.reason for s in carolina
    )
    assert all(s.evidence != "none" for s in past.seats if s.state == "PA")


def test_both_offices_share_the_national_vote(with_2026, sims):
    a = senate.simulate(sims, senate.fit(with_2026), senate.seats_2028(with_2026), 7)
    b = house.simulate(sims, house.fit(with_2026), house.seats_2028(with_2026), 7)
    np.testing.assert_array_equal(a.national, b.national)
    assert house_national(with_2026)[2026] == pytest.approx(house_national(with_2026)[2024])
