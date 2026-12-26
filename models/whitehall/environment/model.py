"""Model 2, the national environment: the national presidential margin expected on election day.

Two parts carry weight:
- History: past national margins centre near even, with a known spread. It favours neither party.
- Fundamentals: a small regression on past elections. It predicts the margin of the PRESIDENT'S party from how the
  president is rated, how the economy is growing, and whether the party is defending its first term. There is no
  constant, so neither a party nor a president starts ahead. The answer is turned into D minus R at the end.

The approval rating is of the sitting president, who may not be on the ballot (in 2028 they can't be). Then only
`Settings.open_seat` of the rating is passed on to the party's nominee, as in 1952, 1960, 1968, 1988, 2000 and 2008.

Approval and growth today are not approval and growth on election day. Each fades toward its usual level at the speed
past readings did, and what is still unknown is added to the error.
"""

import math
from dataclasses import dataclass, replace
from datetime import date, timedelta
from functools import lru_cache

import numpy as np

from whitehall.common.types import Environment, EnvironmentPart
from whitehall.environment.history import Election, History, Reading, load_history

METHOD = "environment-v1"

DECAY_HORIZONS = (90, 180, 270, 365, 545, 730)
"""Days before past elections at which readings are compared with the last one before the vote."""
MIN_ELECTIONS = 6

GENERIC_BALLOT_ERROR = 11.6
"""How far Gallup's last generic ballot missed the PRESIDENTIAL margin, points (root mean square). See tune.py."""


@dataclass(frozen=True)
class Settings:
    inputs: tuple[str, ...]
    """At most three of "approval", "growth", "first_term"."""
    growth_measure: str
    """growth_1q, growth_2q or growth_4q: yearly rate over the latest one, two or four quarters."""
    open_seat: float
    """The share of the approval rating passed on when the president isn't on the ballot."""
    history_elections: int | None
    """The spread of past margins is measured on this many of the latest elections. None: all since 1948."""


# Chosen by `python -m whitehall.environment.tune`: 1976 to 2012, each predicted from the elections before it.
DEFAULT = Settings(
    inputs=("approval", "growth", "first_term"),
    growth_measure="growth_2q",
    open_seat=0.5,
    history_elections=8,
)


@dataclass(frozen=True)
class EnvironmentInputs:
    """What is known on the day. None is unknown, never 0."""

    president_party: str
    """The sitting president's party, "D" or "R"."""
    terms: int
    """Terms in a row that party will have held the White House by election day."""
    president_on_ballot: bool
    approval: Reading | None = None
    """Net approval of the sitting president: approve minus disapprove, and the day it was measured."""
    growth: Reading | None = None
    """Real GDP growth, yearly rate in percent over `Settings.growth_measure`, and the day it was published."""
    generic_ballot: Reading | None = None
    """D minus R for THIS election's Congress. A midterm's ballot doesn't belong here."""
    special_elections: Reading | None = None
    """Not built yet (F-14)."""
    history: History | None = None
    """The past. The committed tables unless given."""


@dataclass(frozen=True)
class Decay:
    """How a reading fades: after t days, exp(-t / days) of its distance from the usual level is left."""

    usual: float
    spread: float
    days: float

    def expected(self, value: float, age: int) -> float:
        return self.usual + self._left(age) * (value - self.usual)

    def sd(self, age: int) -> float:
        return self.spread * math.sqrt(1 - self._left(age) ** 2)

    def _left(self, age: int) -> float:
        return math.exp(-max(age, 0) / self.days)


@dataclass(frozen=True)
class Fit:
    """The regression, fitted on elections before one year. Margins here are the president's party minus the other."""

    inputs: tuple[str, ...]
    slopes: dict[str, float]
    error: float
    """The typical miss when each past election is predicted from the others."""
    decays: dict[str, Decay]
    history_sd: float
    elections: tuple[int, ...]


@lru_cache(maxsize=256)
def fit(
    history: History, before_year: int, settings: Settings = DEFAULT, *, without: frozenset[str] = frozenset()
) -> Fit:
    """Coefficients, error sizes and fade rates from elections before `before_year` only.

    `without` names inputs we don't have today: the regression is fitted again without them.
    """
    past = [e for e in history.elections if e.year < before_year]
    if len(past) < MIN_ELECTIONS:
        raise ValueError(f"{len(past)} elections before {before_year}; {MIN_ELECTIONS} are needed")
    inputs = tuple(name for name in settings.inputs if name not in without)
    y = np.array([_for_president(e.margin, e.president_party) for e in past])
    decays = {name: _decay(history, past, name, settings) for name in inputs if name != "first_term"}
    x = np.array([[_past_value(history, e, name, decays, settings) for name in inputs] for e in past])
    slopes = np.linalg.lstsq(x, y, rcond=None)[0]
    recent = y if settings.history_elections is None else y[-settings.history_elections :]
    return Fit(
        inputs=inputs,
        slopes={name: float(b) for name, b in zip(inputs, slopes, strict=True)},
        error=_left_out_error(x, y),
        decays=decays,
        history_sd=float(np.sqrt(np.mean(recent**2))),
        elections=tuple(e.year for e in past),
    )


def estimate(
    inputs: EnvironmentInputs, as_of: date, election_day: date, *, settings: Settings = DEFAULT
) -> Environment:
    """The national margin on `election_day` as seen on `as_of`, with each part shown on its own."""
    for reading in (inputs.approval, inputs.growth, inputs.generic_ballot, inputs.special_elections):
        if reading is not None and reading.day > as_of:
            raise ValueError(f"a reading from {reading.day} was not known on {as_of}")
    history = inputs.history or load_history()
    without = frozenset(name for name in ("approval", "growth") if getattr(inputs, name) is None)
    fitted = fit(history, election_day.year, settings, without=without)

    spread_from = fitted.elections[-(settings.history_elections or len(fitted.elections)) :]
    fundamentals = _fundamentals(inputs, fitted, election_day, settings)
    past = EnvironmentPart(
        key="history",
        label="Past elections",
        margin=0.0,
        sd=fitted.history_sd,
        weight=1.0,
        as_of=None,
        source="The American Presidency Project",
        detail={"spread_measured_on": f"{spread_from[0]} to {spread_from[-1]}"},
    )
    if fundamentals.margin is None:
        parts, margin, sd = [past, fundamentals], 0.0, fitted.history_sd
    else:
        share, sd = _combine(fundamentals.sd, fitted.history_sd)
        margin = share * fundamentals.margin
        parts = [replace(past, weight=1 - share), replace(fundamentals, weight=share)]
    if without:
        # The two parts' errors are shared, so dropping one can narrow the range. Not knowing must never look surer.
        days_left, on_ballot = (election_day - as_of).days, inputs.president_on_ballot
        full = national_sd(
            days_left, before_year=election_day.year, president_on_ballot=on_ballot, history=history, settings=settings
        )
        sd = max(sd, full)
    return Environment(
        as_of=as_of,
        election_day=election_day,
        margin=margin,
        sd=sd,
        parts=(*parts, _generic_ballot(inputs.generic_ballot), _special_elections(inputs.special_elections)),
        method=METHOD,
    )


def national_sd(
    days_left: int,
    *,
    before_year: int = 2028,
    president_on_ballot: bool = False,
    history: History | None = None,
    settings: Settings = DEFAULT,
) -> float:
    """The error of an estimate made `days_left` days out with fresh approval and growth. It never falls with time."""
    fitted = fit(history or load_history(), before_year, settings)
    ages = dict.fromkeys(fitted.decays, days_left)
    return _combine(_fundamentals_sd(fitted, ages, president_on_ballot, settings), fitted.history_sd)[1]


def inputs_from_polls_and_fred(
    *,
    president_party: str,
    terms: int,
    president_on_ballot: bool,
    net_approval: float | None = None,
    approval_day: date | None = None,
    generic_ballot: float | None = None,
    generic_ballot_day: date | None = None,
    real_gdp: list[tuple[date, float]] | None = None,
    gdp_published_on: date | None = None,
    history: History | None = None,
    settings: Settings = DEFAULT,
) -> EnvironmentInputs:
    """Inputs from numbers already loaded: the site's approval average and FRED's quarterly GDPC1 levels.

    `real_gdp` is (first day of the quarter, level), as FRED gives it. A number without its day is refused.
    """
    return EnvironmentInputs(
        president_party=president_party,
        terms=terms,
        president_on_ballot=president_on_ballot,
        approval=_reading(net_approval, approval_day, "approval"),
        growth=_growth(real_gdp, gdp_published_on, settings.growth_measure) if real_gdp else None,
        generic_ballot=_reading(generic_ballot, generic_ballot_day, "generic ballot"),
        history=history,
    )


def inputs_for_backtest(
    year: int, days_left: int, *, history: History | None = None, settings: Settings = DEFAULT
) -> EnvironmentInputs:
    """What was known `days_left` days before a past election: polls and GDP published by then, and who was running."""
    history = history or load_history()
    election = next((e for e in history.elections if e.year == year), None)
    if election is None:
        raise ValueError(f"no election in {year}")
    day = election.day - timedelta(days_left)
    return EnvironmentInputs(
        president_party=election.president_party,
        terms=election.terms,
        president_on_ballot=election.on_ballot_as_known(day),
        approval=history.approval_on(day),
        growth=history.growth_on(day, settings.growth_measure),
        history=history,
    )


def _for_president(margin: float, president_party: str) -> float:
    """D minus R into the president's party minus the other, and back again."""
    if president_party not in ("D", "R"):
        raise ValueError(f"unknown party {president_party!r}")
    return margin if president_party == "D" else 0.0 - margin


def _first_term(terms: int, president_runs: bool) -> float:
    """1 when the party defends its first term, -1 after two terms or more.

    0 when it is the first term but the president isn't running. That never happened from 1948 to 2012, so the past
    can't say whether the edge belongs to a first term or to a president running. It is the case in 2028.
    """
    if terms >= 2:
        return -1.0
    return 1.0 if president_runs else 0.0


def _past_value(history: History, e: Election, name: str, decays: dict[str, Decay], settings: Settings) -> float:
    if name == "first_term":
        return _first_term(e.terms, e.president_ran)
    reading = _read(history, name, e.day, settings)
    if reading is None:
        raise ValueError(f"no {name} for {e.year}")
    return _scaled(name, reading.value, e.president_ran, decays[name], settings)


def _scaled(name: str, value: float, president_runs: bool, decay: Decay, settings: Settings) -> float:
    """What the regression sees: the distance from the usual level, and less of the approval in an open race."""
    share = settings.open_seat if name == "approval" and not president_runs else 1.0
    return share * (value - decay.usual)


def _read(history: History, name: str, day: date, settings: Settings) -> Reading | None:
    return history.approval_on(day) if name == "approval" else history.growth_on(day, settings.growth_measure)


def _left_out_error(x: np.ndarray, y: np.ndarray) -> float:
    misses = []
    for i in range(len(y)):
        keep = np.arange(len(y)) != i
        misses.append(y[i] - x[i] @ np.linalg.lstsq(x[keep], y[keep], rcond=None)[0])
    return float(np.sqrt(np.mean(np.square(misses))))


def _decay(history: History, past: list[Election], name: str, settings: Settings) -> Decay:
    """How fast early readings lost their link with the last one before the vote, over past elections."""
    last = {e.year: _read(history, name, e.day, settings) for e in past}
    values = np.array([r.value for r in last.values() if r])
    # Approval fades toward even, growth toward its average.
    usual = 0.0 if name == "approval" else float(values.mean())
    spread = float(np.sqrt(np.mean((values - usual) ** 2)))
    pairs = []
    for e in past:
        for days in DECAY_HORIZONS:
            early, late = _read(history, name, e.day - timedelta(days), settings), last[e.year]
            if early and late and early.day < late.day:
                pairs.append(((late.day - early.day).days, early.value - usual, late.value - usual))
    age, early, late = np.array(pairs).T
    grid = np.arange(30, 3001, 10)
    misses = [np.sum((late - np.exp(-age / days) * early) ** 2) for days in grid]
    return Decay(usual, spread, float(grid[int(np.argmin(misses))]))


def _fundamentals_sd(fitted: Fit, ages: dict[str, int], president_on_ballot: bool, settings: Settings) -> float:
    variance = fitted.error**2
    for name, decay in fitted.decays.items():
        share = settings.open_seat if name == "approval" and not president_on_ballot else 1.0
        variance += (fitted.slopes[name] * share * decay.sd(ages[name])) ** 2
    # The cap keeps the blend's error rising with time: past about 2.4 times history's, _combine would start to fall.
    return min(math.sqrt(variance), 2 * fitted.history_sd)


def _fundamentals(inputs: EnvironmentInputs, fitted: Fit, election_day: date, settings: Settings) -> EnvironmentPart:
    label, source = "Approval and the economy", "Presidential approval polls; real GDP from FRED"
    if not fitted.decays:
        return EnvironmentPart("fundamentals", label, None, None, 0.0, None, source, {"status": "missing"})
    margin = 0.0
    detail: dict[str, float | str | None] = {
        "status": "used",
        "president_party": inputs.president_party,
    }
    ages: dict[str, int] = {}
    for name in settings.inputs:
        if name not in fitted.inputs:
            detail[name] = None
            continue
        if name == "first_term":
            value = detail[name] = _first_term(inputs.terms, inputs.president_on_ballot)
        else:
            reading: Reading = getattr(inputs, name)
            ages[name] = (election_day - reading.day).days
            decay = fitted.decays[name]
            expected = decay.expected(reading.value, ages[name])
            detail[name] = reading.value
            detail[f"{name}_expected"] = expected
            value = _scaled(name, expected, inputs.president_on_ballot, decay, settings)
        points = fitted.slopes[name] * value
        margin += points
        detail[f"{name}_points"] = _for_president(points, inputs.president_party)
    return EnvironmentPart(
        key="fundamentals",
        label=label,
        margin=_for_president(margin, inputs.president_party),
        sd=_fundamentals_sd(fitted, ages, inputs.president_on_ballot, settings),
        weight=1.0,
        as_of=max(getattr(inputs, name).day for name in ages),
        source=source,
        detail=detail,
    )


def _combine(sd: float, history_sd: float) -> tuple[float, float]:
    """The weight of the fundamentals and the error of the blend.

    Weights are by accuracy. The two parts learned from the same elections, so their errors are treated as shared: the
    blend's error is the weighted average of theirs, not the smaller number independent errors would give.
    """
    share = history_sd**2 / (sd**2 + history_sd**2)
    return share, share * sd + (1 - share) * history_sd


def _generic_ballot(reading: Reading | None) -> EnvironmentPart:
    label = "Generic congressional ballot"
    if reading is None:
        return EnvironmentPart("generic_ballot", label, None, None, 0.0, None, "VoteHub", {"status": "missing"})
    reason = "In presidential years it has missed the presidential margin by more than guessing an even race"
    detail = {"status": "not_used", "reason": reason}
    return EnvironmentPart(
        "generic_ballot", label, reading.value, GENERIC_BALLOT_ERROR, 0.0, reading.day, "VoteHub", detail
    )


def _special_elections(reading: Reading | None) -> EnvironmentPart:
    if reading is not None:
        raise NotImplementedError("the special-elections index isn't built yet (F-14)")
    detail = {"status": "missing", "reason": "Not built yet (F-14)"}
    return EnvironmentPart("special_elections", "Special elections", None, None, 0.0, None, "Whitehall", detail)


def _reading(value: float | None, day: date | None, what: str) -> Reading | None:
    if value is None:
        return None
    if day is None:
        raise ValueError(f"the {what} figure needs the day it was measured")
    return Reading(value, day)


def _growth(levels: list[tuple[date, float]], published_on: date | None, measure: str) -> Reading | None:
    if published_on is None:
        raise ValueError("GDP needs the day it was published")
    quarters = int(measure.removeprefix("growth_").removesuffix("q"))
    by_quarter = {day.year * 4 + (day.month - 1) // 3: level for day, level in levels}
    newest = max(by_quarter)
    earlier = by_quarter.get(newest - quarters)
    if earlier is None:
        return None
    rate = 100 * ((by_quarter[newest] / earlier) ** (4 / quarters) - 1)
    return Reading(rate, published_on, f"{newest // 4}Q{newest % 4 + 1}")
