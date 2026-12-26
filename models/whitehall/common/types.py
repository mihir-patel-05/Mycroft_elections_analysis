"""What the models hand to each other.

Conventions, everywhere:
- A margin is Democratic minus Republican in percentage points of the TWO-PARTY vote: 100 * (D - R) / (D + R).
  The site's past results use the share of all votes; the two differ when third parties are large (1992).
- None means unknown. It never becomes 0 or 50%.
- `sd` is one standard deviation, in the same points.
- Swapping D and R in the inputs negates every margin and leaves every sd alone. Tests check it for each model.
"""

from dataclasses import dataclass, field
from datetime import date
from enum import StrEnum

import numpy as np


class Office(StrEnum):
    PRESIDENT = "PRESIDENT"
    SENATE = "SENATE"
    HOUSE = "HOUSE"


class PollStatus(StrEnum):
    AVERAGE = "average"
    """Two or more pollsters in the window."""
    TOO_FEW = "too_few"
    """One pollster in the window. Its number is reported, but a forecast may give it little weight."""
    STALE = "stale"
    """Polls exist, none in the window."""
    NONE = "none"
    """No public polling."""


class Evidence(StrEnum):
    NONE = "none"
    THIN = "thin"
    GOOD = "good"


@dataclass(frozen=True)
class Lean:
    """Model 1. How far a place votes from the nation."""

    place: str
    lean: float
    sd: float
    """The error of this lean as a prediction of the next election, not of the average."""
    elections: tuple[int, ...]
    method: str
    note: str | None = None


@dataclass(frozen=True)
class EnvironmentPart:
    key: str
    label: str
    margin: float | None
    """What this part alone says the national margin is. None when it is missing."""
    sd: float | None
    weight: float
    """Its share of the combined estimate, 0 to 1. Parts add up to 1; a missing part has 0."""
    as_of: date | None
    source: str
    detail: dict[str, float | str | None] = field(default_factory=dict)


@dataclass(frozen=True)
class Environment:
    """Model 2. The national margin expected on election day, seen from `as_of`."""

    as_of: date
    election_day: date
    margin: float
    sd: float
    parts: tuple[EnvironmentPart, ...]
    method: str


@dataclass(frozen=True)
class PollAverage:
    """Model 3, for one place (or "US"), one office and one day."""

    office: Office
    place: str
    as_of: date
    status: PollStatus
    margin: float | None
    """None unless status is AVERAGE or TOO_FEW."""
    sd: float | None
    """Sampling and pollster spread only. The error all polls share is added by the forecast."""
    polls: int
    pollsters: int
    newest_end_date: date | None
    method: str
    matchup: tuple[str, str] | None = None
    """(Democrat, Republican) the polls named; None for a generic ballot."""


@dataclass(frozen=True)
class NomineeEffect:
    """Model 6. How much better this person runs than a generic nominee of their party.

    Positive always means better for that person, whatever the party. The forecast turns it into a margin:
    margin = generic + Democrat's effect - Republican's effect.
    """

    candidate_key: str
    party: str
    effect: float
    sd: float
    evidence: Evidence
    polls: int
    pollsters: int
    home_state: str | None
    home_state_effect: float
    published: bool
    """False: the estimate didn't earn its place in backtests, so the site uses 0 and says so."""
    method: str


@dataclass(frozen=True)
class PresidentialSims:
    """Model 5's draws. Senate and House draws are built on these, so all three offices agree in every simulation."""

    units: tuple[str, ...]
    margins: np.ndarray
    """(simulations, units), points."""
    national: np.ndarray
    """(simulations,), the national popular vote margin in each, points."""
    seed: int
    winner_d: np.ndarray
    """(simulations,) bool: whether the Democrat becomes president. A 269-269 tie is settled as the method says."""
    electoral_votes_d: np.ndarray
    """(simulations,) int."""


@dataclass(frozen=True)
class SeatForecast:
    """One place in one office, summarized from the simulations."""

    office: Office
    place: str
    """"PA" for the president and the Senate, "ME-02" or "PA-07" for a district."""
    special: bool
    mean: float | None
    low: float | None
    """10th percentile."""
    high: float | None
    """90th percentile."""
    win_probability_d: float | None
    status: str
    """"forecast", or "insufficient_data" with every number None."""
    reason: str | None = None
