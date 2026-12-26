"""One forecast run, start to end: gather the inputs, then models 1 to 6 for all three offices.

The `gather` functions are the only part that reads anything that changes. `compute` uses nothing but the inputs, the
date, the seed and the committed tables, so a run can be rebuilt from its saved inputs.
"""

import logging
import os
from dataclasses import dataclass, field, fields, replace
from datetime import date
from math import hypot
from typing import Any

import numpy as np
import polars as pl

from whitehall.common import database
from whitehall.common.artifacts import Draws
from whitehall.common.contract import OfficeTotals, to_json
from whitehall.common.places import STATES, UNITS, state_of
from whitehall.common.results import results_from_files
from whitehall.common.types import Environment, Lean, NomineeEffect, Office, PollAverage, PollStatus, SeatForecast
from whitehall.congress import house, senate
from whitehall.congress.model import SeatSims, forecasts
from whitehall.congress.tables import election_day
from whitehall.environment.history import load_history
from whitehall.environment.model import DEFAULT as ENVIRONMENT_SETTINGS
from whitehall.environment.model import EnvironmentInputs, estimate, inputs_from_polls_and_fred
from whitehall.forecast import summary
from whitehall.forecast.combine import votes_before
from whitehall.forecast.president import simulate
from whitehall.forecast.why import RunInputs
from whitehall.lean.home_state import home_state_effects
from whitehall.lean.model import DEFAULT as LEAN_SETTINGS
from whitehall.lean.model import presidential_leans
from whitehall.nominees.model import EffectSettings, FieldMember, effects, under_field_keys
from whitehall.polls.average import METHOD as AVERAGE_METHOD
from whitehall.polls.average import ErrorSettings, averages, compute_average
from whitehall.polls.types import Poll, Question

log = logging.getLogger(__name__)

RESULTS_SOURCES = "RESULTS_PROVIDER_ENABLED_IDS"
"""The API's own setting: the results sources the site shows, separated by commas."""

MODEL_KEY = "forecast-2028"
MODEL_VERSION = "v1"
ELECTION_YEAR = 2028
ELECTION_DAY = date(2028, 11, 7)
N_SIMS = 10_000
SAVED_STEP = 0.1
"""Saved margins are rounded to a tenth of a point. The encoding never rounds a winner away."""

# The White House as it stands: a Republican first term, and a president the 22nd Amendment keeps off the ballot.
PRESIDENT, PRESIDENT_PARTY, TERMS, PRESIDENT_ON_BALLOT = "Donald Trump", "R", 1, False


@dataclass(frozen=True)
class Inputs:
    """Everything a run reads that can change from one day to the next. An empty table or list means we had none."""

    results: pl.DataFrame
    approval: list[Poll] = field(default_factory=list)
    generic_ballot: list[Poll] = field(default_factory=list)
    """For the 2028 Congress. A midterm's says nothing here."""
    race_polls: list[Poll] = field(default_factory=list)
    gdp_growth: pl.DataFrame = field(default_factory=lambda: pl.DataFrame(schema=GDP_SCHEMA))
    """Quarterly growth at a yearly rate: `period`, `value`, `fetched_on`."""
    candidates: pl.DataFrame = field(default_factory=lambda: pl.DataFrame(schema=FIELD_SCHEMA))
    committed_readings: bool = False
    """No database was read: approval and growth come from the committed history tables, each with its own day."""


GDP_SCHEMA = {"period": pl.Date, "value": pl.Float64, "fetched_on": pl.Date}
FIELD_SCHEMA = {
    "key": pl.String, "name": pl.String, "party": pl.String, "status": pl.String,
    "status_date": pl.Date, "home_state": pl.String, "fec_candidate_id": pl.String,
}  # fmt: skip
SHAPES: dict[str, Any] = {"approval": list[Poll], "generic_ballot": list[Poll], "race_polls": list[Poll]}
"""What runs.load_inputs needs to rebuild `Inputs`."""

SETTINGS = {
    "lean": LEAN_SETTINGS,
    "environment": ENVIRONMENT_SETTINGS,
    "poll_average": ErrorSettings(),
    "nominees": EffectSettings(),
    "senate": senate.SETTINGS,
    "house": house.SETTINGS,
}
"""Saved with every run's inputs, to see later which settings it used."""


@dataclass(frozen=True)
class Forecast:
    leans: dict[str, Lean]
    environment: Environment
    poll_averages: list[PollAverage]
    forecasts: list[SeatForecast]
    totals: list[OfficeTotals]
    nominee_effects: list[NomineeEffect]
    draws: dict[str, Draws]
    house_coverage: house.Coverage

    def parts(self) -> dict[str, Any]:
        """The arguments of contract.to_document."""
        return {
            "leans": list(self.leans.values()),
            "environment": self.environment,
            "poll_averages": self.poll_averages,
            "forecasts": self.forecasts,
            "totals": self.totals,
            "nominee_effects": self.nominee_effects,
        }


def to_save(inputs: Inputs) -> dict[str, Any]:
    return {f.name: getattr(inputs, f.name) for f in fields(Inputs)} | {"settings": SETTINGS}


def from_saved(saved: dict[str, Any]) -> Inputs:
    """What `to_save` gave, read back by runs.load_inputs."""
    if saved["settings"] != to_json(SETTINGS):
        log.warning("This run used other settings than the code has now, so its numbers will differ")
    return Inputs(**{f.name: saved[f.name] for f in fields(Inputs)})


def newest(inputs: Inputs, as_of: date) -> dict[str, date | None]:
    """How new each input is. None means we had none of it."""
    environment = environment_inputs(inputs, as_of)
    return {
        "results": election_day(int(inputs.results["year"].max())),
        "approval": environment.approval and environment.approval.day,
        "generic_ballot": environment.generic_ballot and environment.generic_ballot.day,
        "race_polls": max((p.end_date for p in inputs.race_polls), default=None),
        "gdp": environment.growth and environment.growth.day,
        "candidates": inputs.candidates["status_date"].max(),
    }


def gather_files() -> Inputs:
    """What the repository holds: results to 2024, and the committed approval and growth history. No polls."""
    return Inputs(results=results_from_files(), committed_readings=True)


def gather_database(as_of: date) -> Inputs:
    sources = os.environ.get(RESULTS_SOURCES)
    if sources is None:
        raise RuntimeError(f"{RESULTS_SOURCES} is not set. Give it the API's value, or nothing for no 2026 results.")
    providers = [key.strip() for key in sources.split(",") if key.strip()]
    with database.read_only() as main:
        results = pl.concat([database.past_results(main), database.results_2026(main, providers)])
        gdp, candidates = database.indicator(main), database.presidential_field(main)
    if results.is_empty():
        raise RuntimeError("The database holds no past results. Load them first (docs/plans/past-results-import.md).")
    with database.read_only(env=database.POLLS_URL) as polls:
        return Inputs(
            results=results,
            approval=database.approval_polls(polls, PRESIDENT, as_of),
            generic_ballot=database.generic_ballot_polls(polls, ELECTION_YEAR, as_of),
            race_polls=[
                poll
                for poll in database.polls(polls, question=Question.HEAD_TO_HEAD, as_of=as_of)
                if poll.office == Office.PRESIDENT
            ],
            gdp_growth=gdp,
            candidates=candidates,
        )


def _net_approval(polls: list[Poll], as_of: date) -> tuple[float, date] | tuple[None, None]:
    """Approve minus disapprove, in points of everyone asked, as the site shows it. None without an average."""
    site = compute_average(polls, as_of)
    shares = {c.name.strip().lower(): c.pct for c in site.candidates}
    if site.status != PollStatus.AVERAGE or not {"approve", "disapprove"} <= shares.keys():
        return None, None
    return shares["approve"] - shares["disapprove"], site.newest_end_date


def _quarter(day: date) -> int:
    return day.year * 4 + (day.month - 1) // 3


def _levels(growth: pl.DataFrame) -> list[tuple[date, float]]:
    """Quarterly growth at a yearly rate, turned back into a level that starts at 1 before the first quarter."""
    days: list[date] = growth["period"].to_list()
    # A missing quarter is unknown, not a quarter without growth, so only the unbroken run up to the newest counts.
    gaps = [i for i in range(1, len(days)) if _quarter(days[i]) != _quarter(days[i - 1]) + 1]
    growth = growth[gaps[-1] :] if gaps else growth
    levels = np.cumprod((1 + growth["value"].to_numpy() / 100) ** 0.25)
    first: date = growth["period"][0]
    before = date(first.year - (first.month <= 3), (first.month - 4) % 12 + 1, 1)
    return [(before, 1.0), *zip(growth["period"].to_list(), levels.tolist(), strict=True)]


def environment_inputs(inputs: Inputs, as_of: date) -> EnvironmentInputs:
    who = {"president_party": PRESIDENT_PARTY, "terms": TERMS, "president_on_ballot": PRESIDENT_ON_BALLOT}
    if inputs.committed_readings:
        history = load_history()
        growth = history.growth_on(as_of, ENVIRONMENT_SETTINGS.growth_measure)
        return EnvironmentInputs(**who, approval=history.approval_on(as_of), growth=growth)
    approval, approval_day = _net_approval(inputs.approval, as_of)
    ballot = averages(
        inputs.generic_ballot, Office.HOUSE, "US", as_of, question="generic-ballot", subject=str(ELECTION_YEAR)
    ).get(None)
    ballot = ballot if ballot and ballot.status == PollStatus.AVERAGE else None
    gdp = inputs.gdp_growth.sort("period")
    return inputs_from_polls_and_fred(
        **who,
        net_approval=approval,
        approval_day=approval_day,
        generic_ballot=ballot and ballot.margin,
        generic_ballot_day=ballot and ballot.newest_end_date,
        real_gdp=None if gdp.is_empty() else _levels(gdp),
        gdp_published_on=None if gdp.is_empty() else gdp["fetched_on"][-1],
    )


def _nominees(candidates: pl.DataFrame) -> tuple[str, str] | None:
    """Both parties' nominees, once there are two."""
    named = candidates.filter(pl.col("status") == "NOMINEE")
    keys = {party: named.filter(pl.col("party") == party)["key"].to_list() for party in "DR"}
    return (keys["D"][0], keys["R"][0]) if len(keys["D"]) == len(keys["R"]) == 1 else None


def field_members(candidates: pl.DataFrame) -> list[FieldMember]:
    """Everyone who may still be nominated by either major party."""
    return [
        FieldMember(
            key=c["key"],
            party=c["party"],
            home_state=c["home_state"] if c["home_state"] in STATES else None,
            also_known_as=tuple(k for k in (c["fec_candidate_id"], f"name:{c['name'].lower()}") if k),
        )
        for c in candidates.iter_rows(named=True)
        if c["party"] in ("D", "R") and c["status"] not in ("WITHDRAWN", "DECLINED")
    ]


def presidential_averages(inputs: Inputs, as_of: date) -> list[PollAverage]:
    """The country and every unit, "none" included.

    The headline forecast is about generic nominees until both parties have one, so a poll naming anyone else is
    evidence about that person (model 6) and isn't used here.
    """
    nominees = _nominees(inputs.candidates)
    # Polls call a person by an FEC id or a name, the field by its own key.
    polls = under_field_keys(inputs.race_polls, field_members(inputs.candidates))
    result = []
    for place in ("US", *UNITS):
        nothing = PollAverage(
            Office.PRESIDENT, place, as_of, PollStatus.NONE, None, None, 0, 0, None, AVERAGE_METHOD, nominees
        )
        result.append(averages(polls, Office.PRESIDENT, place, as_of).get(nominees, nothing))
    return result


def _with_home_states(leans: dict[str, Lean], inputs: Inputs) -> dict[str, Lean]:
    """Leans are measured without home-state advantages. Once both nominees are known, theirs are added."""
    if not (nominees := _nominees(inputs.candidates)):
        return leans
    home_states = {m.key: m.home_state for m in field_members(inputs.candidates)}
    advantages = home_state_effects(inputs.results, ELECTION_YEAR)
    leans = dict(leans)
    for key, sign in zip(nominees, (1, -1), strict=True):
        if not (home := home_states[key]):
            log.warning("%s has no home state in the list of candidates, so none is counted", key)
            continue
        effect, sd = advantages[home]
        for place in (u for u in UNITS if state_of(u) == home):
            lean = leans[place]
            leans[place] = replace(lean, lean=lean.lean + sign * effect, sd=hypot(lean.sd, sd))
    return leans


def estimates(inputs: Inputs, as_of: date) -> RunInputs:
    """Models 1 to 3: what goes into the simulation, and what "why it moved" compares between two runs."""
    environment = estimate(environment_inputs(inputs, as_of), as_of, ELECTION_DAY)
    return RunInputs.of(
        _with_home_states(presidential_leans(inputs.results, ELECTION_YEAR), inputs),
        environment,
        presidential_averages(inputs, as_of),
        days_left=(ELECTION_DAY - as_of).days,
        last_votes=votes_before(inputs.results, ELECTION_YEAR),
    )


def _chamber(office: Office, sims: SeatSims, totals: Any, extras: dict[str, Any]) -> OfficeTotals | None:
    if totals.status != "forecast":
        log.info("%s: no chamber total. %s", office, totals.reason)
        return None
    return OfficeTotals(
        office=office,
        win_probability_d=totals.control_probability_d,
        win_probability_r=totals.control_probability_r,
        tie_probability=totals.tie_probability,
        distribution=totals.distribution,
        extras={"mean_d": totals.mean_d, "low_d": totals.low_d, "high_d": totals.high_d} | extras,
    )


def compute(inputs: Inputs, as_of: date, *, seed: int, n_sims: int = N_SIMS) -> Forecast:
    if as_of > ELECTION_DAY:
        raise ValueError("The election is over")
    before = estimates(inputs, as_of)
    polls = before.national_polls + before.state_polls
    sims = simulate(
        before.leans, before.environment, polls,
        seed=seed, n_sims=n_sims, days_left=before.days_left, last_votes=before.last_votes,
    )  # fmt: skip
    president = summary.totals(sims)
    # One seed for both chambers, so they share each simulation's year.
    senate_sims = senate.simulate(sims, senate.fit(inputs.results), senate.seats_2028(inputs.results), seed)
    house_seats = house.seats_2028(inputs.results)
    house_sims = house.simulate(sims, house.fit(inputs.results), house_seats, seed)

    totals = [
        OfficeTotals(
            office=Office.PRESIDENT,
            win_probability_d=president.win_probability_d,
            win_probability_r=president.win_probability_r,
            tie_probability=president.tie_probability,
            distribution={d: n / n_sims for d, n in president.electoral_votes_d_histogram.items()},
            extras={
                "tipping_points": president.tipping_point,
                "popular_vote_split": {
                    "d_wins_vote_only": president.d_wins_popular_vote_only,
                    "r_wins_vote_only": president.r_wins_popular_vote_only,
                },
                "popular_vote_mean": president.popular_vote_mean,
                "tie_rule": "269-269: a coin flip",
            },
        ),
        _chamber(Office.SENATE, senate_sims, senate.control(senate_sims, sims), {"tie_rule": senate.TIE_RULE}),
        _chamber(Office.HOUSE, house_sims, house.control(house_sims), {"experimental": True}),
    ]
    draws: dict[str, Draws] = {
        "president.margins": ([(u, False) for u in sims.units], sims.margins, SAVED_STEP),
        "president.national": ([("US", False)], sims.national[:, None], SAVED_STEP),
    }
    for name, seats in (("senate", senate_sims), ("house", house_sims)):
        draws[f"{name}.margins"] = ([(s.place, s.special) for s in seats.seats], seats.margins, SAVED_STEP)
    return Forecast(
        leans=dict(before.leans),
        environment=before.environment,
        poll_averages=presidential_averages(inputs, as_of),
        forecasts=[*summary.seat_forecasts(sims), *forecasts(senate_sims), *forecasts(house_sims)],
        totals=[t for t in totals if t],
        nominee_effects=effects(
            inputs.race_polls,
            field_members(inputs.candidates),
            home_state_effects(inputs.results, ELECTION_YEAR),
            as_of=as_of,
        ),
        draws=draws,
        house_coverage=house.coverage(house_seats),
    )
