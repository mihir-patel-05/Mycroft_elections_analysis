"""A poll as the models read it. One question of one survey, as one row of the polls database (`polls` and
`poll_answers` in backend/prisma/polls/schema.prisma): a survey that tests three matchups is three `Poll`s with the same
pollster and dates.
"""

from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from typing import NamedTuple

from whitehall.common.types import Office


class Question(StrEnum):
    """What was asked. The values are the database's `poll_type`, except HEAD_TO_HEAD, which is every race poll."""

    HEAD_TO_HEAD = "head-to-head"
    """Named (or generic) nominees of different parties, in a general election."""
    GENERIC_BALLOT = "generic-ballot"
    APPROVAL = "approval"
    FAVORABILITY = "favorability"
    PRIMARY = "presidential-primary"
    """Never evidence about the general election."""


class PollAnswer(NamedTuple):
    choice: str
    """As the pollster reported it: a name, "Undecided", "Approve"."""
    pct: float
    party: str | None = None
    """As the backend writes it: "DEM", "REP", "IND", ... None when unknown."""
    candidate_key: str | None = None
    """The FEC id when the answer matched a candidate."""


@dataclass(frozen=True)
class Poll:
    id: str
    pollster: str
    start_date: date | None
    end_date: date
    sample_size: int | None
    population: str
    """LV, RV, V, A or UNKNOWN."""
    is_internal: bool
    """Released by a campaign or party. Never averaged."""
    partisan: str | None
    """The party a sponsor works for, or None when the source marks none."""
    office: Office
    """PRESIDENT for approval and favorability, HOUSE for the generic congressional ballot."""
    place: str
    """"US", "PA", "ME-02", "PA-07"."""
    answers: tuple[PollAnswer, ...]
    """In the source's order."""
    question: Question = Question.HEAD_TO_HEAD
    subject: str | None = None
    """Who or what a question without a race is about: "2028", a president's name."""
