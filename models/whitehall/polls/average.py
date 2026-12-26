"""Model 3's simple average, `polls-avg-v1`: the site's own method (backend/src/services/polls/average.ts), in Python.

`compute_average` is that method exactly, checked against the TypeScript's output in tests/test_polls.py. `average` uses
its rules and weights for one matchup and adds what a forecast needs: the two-party margin and its error.
"""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from math import floor, sqrt
from statistics import median
from unicodedata import combining, normalize

from whitehall.common.results import two_party_margin
from whitehall.common.types import Office, PollAverage, PollStatus
from whitehall.polls.reading import (
    POPULATION_RANK,
    answer_key,
    is_other_answer,
    matchup,
    poll_margin,
    sampling_sd,
    sides,
    usable,
)
from whitehall.polls.types import Poll, Question

METHOD = "polls-avg-v1"
WINDOW_DAYS = 30
HALF_LIFE_DAYS = 14
MAX_SAMPLE = 5000
DEFAULT_SAMPLE = 600
MIN_POLLSTERS = 2


@dataclass(frozen=True)
class ErrorSettings:
    """How wrong the average may be. UNTESTED starting points: we hold no historical polls to tune them on."""

    design_effect: float = 1.3
    """How much weighting a survey inflates its sampling variance."""
    pollster_sd: float = 3.0
    """How far one pollster's margin sits from the others beyond sampling error, before seeing this place's polls."""
    pollster_sd_weight: float = 4.0
    """How many pollsters' worth of evidence that starting value counts for."""


@dataclass(frozen=True)
class AverageCandidate:
    key: str
    name: str
    party: str | None
    candidate_key: str | None
    pct: float
    polls: int


@dataclass(frozen=True)
class SiteAverage:
    """The same fields as `PollAverage` in average.ts. `margin` is leader minus runner-up, not D minus R."""

    status: PollStatus
    poll_ids: tuple[str, ...] = ()
    pollster_count: int = 0
    newest_end_date: date | None = None
    candidates: tuple[AverageCandidate, ...] = ()
    leader_key: str | None = None
    margin: float | None = None


def round1(value: float) -> float:
    """JavaScript's Math.round(value * 10) / 10: halves go up, also for negative numbers."""
    tenths = value * 10
    whole = floor(tenths)
    return (whole + (tenths - whole >= 0.5)) / 10


def _name_order(name: str) -> tuple[str, str, str]:
    """Close to localeCompare: letters first, then accents, then lower case before upper."""
    decomposed = normalize("NFD", name)
    letters = "".join(c for c in decomposed if not combining(c))
    return letters.lower(), decomposed.lower(), name.swapcase()


def latest_per_pollster(polls: Iterable[Poll]) -> list[Poll]:
    """The newest poll from each pollster, preferring likely voters and then the larger sample."""

    def rank(p: Poll) -> tuple:
        return p.end_date, -POPULATION_RANK.get(p.population, 9), p.sample_size or 0

    best: dict[str, Poll] = {}
    for poll in polls:
        key = poll.pollster.strip().lower()
        if key not in best or rank(poll) > rank(best[key]):
            best[key] = poll
    return list(best.values())


def in_window(polls: Iterable[Poll], as_of: date) -> list[Poll]:
    start = as_of - timedelta(days=WINDOW_DAYS)
    return [p for p in polls if not p.is_internal and start <= p.end_date <= as_of]


def samples(polls: Sequence[Poll]) -> list[float]:
    """Each poll's sample size; a missing one takes the median of the others."""
    known = [p.sample_size for p in polls if p.sample_size]
    fallback = median(known) if known else DEFAULT_SAMPLE
    return [min(p.sample_size or fallback, MAX_SAMPLE) for p in polls]


def poll_weights(polls: Sequence[Poll], as_of: date) -> list[float]:
    return [
        sqrt(n) * 0.5 ** ((as_of - p.end_date).days / HALF_LIFE_DAYS)
        for p, n in zip(polls, samples(polls), strict=True)
    ]


def compute_average(polls: Sequence[Poll], as_of: date) -> SiteAverage:
    """`computeAverage` in average.ts, rule for rule. The caller passes one race's polls."""
    if not polls:
        return SiteAverage(PollStatus.NONE)
    newest = max(p.end_date for p in polls)
    recent = in_window(polls, as_of)
    if not recent:
        return SiteAverage(PollStatus.STALE, newest_end_date=newest)

    used = latest_per_pollster(recent)
    # Newest first, so a candidate's name and party come from the latest poll that lists them.
    ordered = sorted(zip(used, poll_weights(used, as_of), strict=True), key=lambda pw: pw[0].end_date, reverse=True)
    first_seen, total, weight_of, count = {}, defaultdict(float), defaultdict(float), defaultdict(int)
    for poll, weight in ordered:
        counted = set()
        for answer in poll.answers:
            key = answer_key(answer)
            if is_other_answer(answer.choice) or key in counted:
                continue
            counted.add(key)
            first_seen.setdefault(key, answer)
            total[key] += answer.pct * weight
            weight_of[key] += weight
            count[key] += 1

    candidates = [
        AverageCandidate(key, a.choice, a.party, a.candidate_key, round1(total[key] / weight_of[key]), count[key])
        for key, a in first_seen.items()
        if count[key] * 2 >= len(used)
    ]
    candidates.sort(key=lambda c: (-c.pct, _name_order(c.name)))
    ids = tuple(p.id for p in used)
    if len(used) < MIN_POLLSTERS:
        return SiteAverage(PollStatus.TOO_FEW, ids, len(used), newest)
    margin = round1(candidates[0].pct - candidates[1].pct) if len(candidates) > 1 else None
    leader = candidates[0].key if margin else None
    return SiteAverage(PollStatus.AVERAGE, ids, len(used), newest, tuple(candidates), leader, margin or None)


def _margin_and_sd(used: Sequence[Poll], as_of: date, settings: ErrorSettings) -> tuple[float, float]:
    raw = poll_weights(used, as_of)
    w = [x / sum(raw) for x in raw]
    pairs = [sides(p) for p in used]
    first = sum(wi * a.pct for wi, (a, _) in zip(w, pairs, strict=True))
    second = sum(wi * b.pct for wi, (_, b) in zip(w, pairs, strict=True))
    margin = two_party_margin(first, second)

    sampling = [
        sampling_sd(a.pct, b.pct, n, settings.design_effect) ** 2
        for (a, b), n in zip(pairs, samples(used), strict=True)
    ]
    # How much the pollsters disagree beyond sampling error, pulled towards the starting value while they are few.
    start = settings.pollster_sd**2
    between = start
    concentration = sum(wi**2 for wi in w)
    if concentration < 1:
        seen = sum(wi * (poll_margin(p) - margin) ** 2 for wi, p in zip(w, used, strict=True))
        expected = sum(wi * (1 - wi) * s for wi, s in zip(w, sampling, strict=True))
        measured = max(0.0, (seen - expected) / (1 - concentration))
        evidence = 1 / concentration - 1
        prior = settings.pollster_sd_weight
        between = (prior * start + evidence * measured) / (prior + evidence)
    return margin, sqrt(sum(wi**2 * (s + between) for wi, s in zip(w, sampling, strict=True)))


def by_matchup(polls: Iterable[Poll]) -> dict[tuple[str, str] | None, list[Poll]]:
    groups: dict[tuple[str, str] | None, list[Poll]] = {}
    for poll in polls:
        groups.setdefault(matchup(poll), []).append(poll)
    return groups


def choose_matchup(groups: dict[tuple[str, str] | None, list[Poll]], as_of: date) -> tuple[str, str] | None:
    """The matchup that stands for a place: the most pollsters in the window, then the newest poll, then the most polls.

    The last tie is broken by name order, ignoring which party each name belongs to.
    """

    def rank(key: tuple[str, str] | None) -> tuple:
        polls = groups[key]
        public = [p for p in polls if not p.is_internal]
        pollsters = {p.pollster.strip().lower() for p in in_window(polls, as_of)}
        newest = max((p.end_date for p in public), default=date.min)
        return -len(pollsters), -newest.toordinal(), -len(public), sorted(key or ())

    return min(groups, key=rank)


def averages(
    polls: Iterable[Poll],
    office: Office,
    place: str,
    as_of: date,
    *,
    question: Question = Question.HEAD_TO_HEAD,
    subject: str | None = None,
    settings: ErrorSettings | None = None,
) -> dict[tuple[str, str] | None, PollAverage]:
    """Every matchup polled in a place, each averaged on its own. The key None is generic nominees."""
    settings = settings or ErrorSettings()
    result = {}
    for key, group in by_matchup(usable(polls, office, place, as_of, question, subject)).items():
        site = compute_average(group, as_of)
        used = [p for p in group if p.id in site.poll_ids]
        margin, sd = _margin_and_sd(used, as_of, settings) if used else (None, None)
        counts = len(used), site.pollster_count, site.newest_end_date
        result[key] = PollAverage(office, place, as_of, site.status, margin, sd, *counts, METHOD, key)
    return result


def average(
    polls: Iterable[Poll],
    office: Office,
    place: str,
    as_of: date,
    *,
    matchup: tuple[str, str] | None = None,
    question: Question = Question.HEAD_TO_HEAD,
    subject: str | None = None,
    settings: ErrorSettings | None = None,
) -> PollAverage:
    """One place's average, for `matchup` or for `choose_matchup`'s pick. Different matchups are never mixed."""
    chosen = usable(polls, office, place, as_of, question, subject)
    key = matchup or (choose_matchup(by_matchup(chosen), as_of) if chosen else None)
    found = averages(chosen, office, place, as_of, question=question, subject=subject, settings=settings)
    nothing = PollAverage(office, place, as_of, PollStatus.NONE, None, None, 0, 0, None, METHOD, key)
    return found.get(key, nothing)
