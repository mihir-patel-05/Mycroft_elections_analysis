"""What a poll says about the two sides of its question. Shared by the average, the trend and nominee effects."""

import re
from collections.abc import Callable, Iterable
from datetime import date
from math import sqrt

from whitehall.common.results import two_party_margin
from whitehall.common.types import Office
from whitehall.polls.types import Poll, PollAnswer, Question

POPULATION_RANK = {"LV": 0, "RV": 1, "V": 2, "A": 3, "UNKNOWN": 4}
GENERIC = "generic"
"""The key of an unnamed nominee ("the Democratic candidate")."""

_FLAGS = re.IGNORECASE | re.ASCII
_OTHER = re.compile(
    r"^(undecided|other|others|someone else|somebody else|not sure|unsure|don'?t know|do not know|refused|no answer"
    r"|no opinion|neither|none|wouldn'?t vote|would not vote|will not vote|third[- ]party|another candidate|skipped)\b",
    _FLAGS,
)
_GENERIC = re.compile(
    r"^(generic\b.*|(the |a |an )?(democrat|democratic|republican|dem|rep|gop)( party)?( candidate| nominee)?)$", _FLAGS
)
_SIDES = {
    **dict.fromkeys(("D", "DEM", "DEMOCRAT", "DEMOCRATIC", "DFL"), "D"),
    **dict.fromkeys(("R", "REP", "REPUBLICAN", "GOP"), "R"),
}
"""The spellings `normalizeParty` in votehub-client.ts knows."""
_PAIRS = {Question.APPROVAL: ("approve", "disapprove"), Question.FAVORABILITY: ("favorable", "unfavorable")}


def is_other_answer(choice: str) -> bool:
    """ "Undecided", "Other": answers that are not a candidate. The same list as race-match.ts."""
    return bool(_OTHER.match(choice.strip()))


def answer_key(answer: PollAnswer) -> str:
    return answer.candidate_key or f"name:{answer.choice.strip().lower()}"


def nominee_key(answer: PollAnswer) -> str:
    """Like `answer_key`, with every spelling of an unnamed nominee as `GENERIC`."""
    if answer.candidate_key is None and _GENERIC.match(answer.choice.strip()):
        return GENERIC
    return answer_key(answer)


def side_of(party: str | None) -> str | None:
    """ "DEM" -> "D", "REP" -> "R", anything else -> None."""
    return _SIDES.get(party.strip().upper()) if party else None


def sides(poll: Poll) -> tuple[PollAnswer, PollAnswer] | None:
    """The two answers the margin is between: (Democrat, Republican), or (approve, disapprove).

    None when the poll has no such pair: one party only, or two people of one party on the same ballot.
    """
    if poll.question == Question.PRIMARY:
        return None
    found: dict[str, dict[str, PollAnswer]] = {"first": {}, "second": {}}
    pair = _PAIRS.get(poll.question)
    for answer in poll.answers:
        if is_other_answer(answer.choice):
            continue
        if pair:
            side, first, second = answer.choice.strip().lower(), *pair
        else:
            by_name = answer.choice if poll.question == Question.GENERIC_BALLOT else None
            side, first, second = side_of(answer.party) or side_of(by_name), "D", "R"
        if side in (first, second):
            # The same person under two spellings counts once, as the first.
            found["first" if side == first else "second"].setdefault(nominee_key(answer), answer)
    if len(found["first"]) != 1 or len(found["second"]) != 1:
        return None
    a, b = next(iter(found["first"].values())), next(iter(found["second"].values()))
    return (a, b) if a.pct > 0 and b.pct > 0 else None


def matchup(poll: Poll) -> tuple[str, str] | None:
    """(Democrat's key, Republican's key) for a head-to-head that names at least one of them; otherwise None."""
    pair = sides(poll) if poll.question == Question.HEAD_TO_HEAD else None
    keys = (nominee_key(pair[0]), nominee_key(pair[1])) if pair else None
    return None if keys == (GENERIC, GENERIC) else keys


def poll_margin(poll: Poll) -> float | None:
    """Two-party points, first side minus second."""
    pair = sides(poll)
    return two_party_margin(pair[0].pct, pair[1].pct) if pair else None


def sampling_sd(first: float, second: float, sample: float, design_effect: float) -> float:
    """The sampling error of a two-party margin, in points. Only people who chose a side count towards the sample."""
    share = first / (first + second)
    effective = sample * (first + second) / 100 / design_effect
    return 200 * sqrt(share * (1 - share) / effective)


def usable(
    polls: Iterable[Poll], office: Office, place: str, as_of: date, question: Question, subject: str | None
) -> list[Poll]:
    """The polls about one question in one place that had ended by `as_of` and have a two-party margin.

    Internals are kept: the average reports "stale" rather than "none" when they are all there is.
    """
    chosen = [
        p
        for p in polls
        if p.office == office
        and p.place == place
        and p.question == question
        and p.end_date <= as_of
        and (subject is None or p.subject == subject)
        and sides(p)
    ]
    subjects = {p.subject for p in chosen}
    if question != Question.HEAD_TO_HEAD and len(subjects) > 1:
        raise ValueError(
            f"{question} polls of several subjects can't be averaged together: {sorted(map(str, subjects))}"
        )
    return chosen


def separate_waves[T](items: Iterable[T], poll_of: Callable[[T], Poll]) -> list[T]:
    """One pollster's surveys, newest first, leaving out any whose field dates overlap a newer one that was kept.

    A tracking poll published daily reuses most of its respondents, so its overlapping releases are not new evidence.
    """
    kept: list[T] = []
    earliest: date | None = None
    for item in sorted(items, key=lambda i: poll_of(i).end_date, reverse=True):
        poll = poll_of(item)
        if earliest is None or poll.end_date < earliest:
            kept.append(item)
            earliest = min(poll.start_date or poll.end_date, poll.end_date)
    return kept
