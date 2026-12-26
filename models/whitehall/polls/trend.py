"""Model 3's trend, `polls-trend-v1`: where opinion stood each day, after allowing for pollsters that lean one way.

A Kalman filter and smoother on two kinds of unknown:
- the level: today's margin is yesterday's plus a small random step (a local-level model)
- one house effect per pollster: a constant added to every one of its polls

A house effect is pulled towards zero by the same amount whichever way it points. The level starts knowing nothing, so
only the differences between pollsters inform the house effects and they add up to about zero on their own: if every
pollster leans the same way, no average of them can tell. A place with one pollster keeps that pollster's possible bias
in its range.

To replace this model, keep `trend_average`'s arguments and its `PollAverage`. Nothing else reads the inside.
"""

from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import date, timedelta

import numpy as np

from whitehall.common.types import Office, PollAverage, PollStatus
from whitehall.polls.average import (
    MIN_POLLSTERS,
    by_matchup,
    choose_matchup,
    in_window,
    latest_per_pollster,
    samples,
)
from whitehall.polls.reading import poll_margin, sampling_sd, separate_waves, sides, usable
from whitehall.polls.types import Poll, Question

METHOD = "polls-trend-v1"
_UNKNOWN_LEVEL_SD = 200.0
"""Wider than any margin can be, so the first poll sets the level."""


@dataclass(frozen=True)
class TrendSettings:
    """Points of two-party margin. UNTESTED starting points: we hold no historical polls to tune them on."""

    daily_sd: float = 0.3
    """How far opinion moves in a day; about 1.6 points in a month."""
    house_sd: float = 2.5
    """How far pollsters' constant leans spread around zero."""
    poll_sd: float = 1.5
    """How far one poll misses beyond its sampling error and its pollster's lean."""
    design_effect: float = 1.3
    """How much weighting a survey inflates its sampling variance."""


@dataclass(frozen=True)
class HouseEffect:
    pollster: str
    effect: float
    """Positive: its polls run more Democratic (or approving) than the others'."""
    sd: float
    polls: int


@dataclass(frozen=True)
class Trend:
    days: tuple[PollAverage, ...]
    """One per day. Every day but the last also uses the polls that came after it, so a backtest reads only the last."""
    houses: tuple[HouseEffect, ...]


def _separate_polls(polls: Iterable[Poll]) -> dict[str, list[Poll]]:
    """Each pollster's surveys that don't share respondents. Likely and registered voters of one survey count once."""
    by_pollster: dict[str, list[Poll]] = {}
    for poll in polls:
        if not poll.is_internal:
            by_pollster.setdefault(poll.pollster.strip().lower(), []).append(poll)
    result = {}
    for pollster, group in sorted(by_pollster.items()):
        by_day: dict[date, list[Poll]] = {}
        for poll in group:
            by_day.setdefault(poll.end_date, []).append(poll)
        result[pollster] = separate_waves(
            [latest_per_pollster(same_day)[0] for same_day in by_day.values()], lambda p: p
        )
    return result


def _smooth(
    days: int, observations: list[tuple[int, int, float, float]], houses: int, settings: TrendSettings
) -> tuple[np.ndarray, np.ndarray]:
    """Each day's mean and covariance of [level, house effects...]. An observation is (day, house, margin, variance)."""
    size = houses + 1
    step = np.zeros((size, size))
    step[0, 0] = settings.daily_sd**2
    mean = np.zeros(size)
    cov = np.diag([_UNKNOWN_LEVEL_SD**2, *[settings.house_sd**2] * houses])
    by_day: dict[int, list[tuple[int, float, float]]] = {}
    for day, house, margin, variance in observations:
        by_day.setdefault(day, []).append((house, margin, variance))

    means, covs = np.zeros((days, size)), np.zeros((days, size, size))
    for day in range(days):
        if day:
            cov = cov + step
        for house, margin, variance in by_day.get(day, []):
            seen = np.zeros(size)
            seen[[0, house + 1]] = 1
            spread = cov @ seen
            gain = spread / (seen @ spread + variance)
            mean = mean + gain * (margin - seen @ mean)
            keep = np.eye(size) - np.outer(gain, seen)
            cov = keep @ cov @ keep.T + variance * np.outer(gain, gain)
        means[day], covs[day] = mean, cov

    for day in range(days - 2, -1, -1):
        ahead = covs[day] + step
        back = np.linalg.solve(ahead, covs[day]).T
        means[day] += back @ (means[day + 1] - means[day])
        covs[day] += back @ (covs[day + 1] - ahead) @ back.T
    return means, covs


def fit_trend(
    polls: Iterable[Poll],
    office: Office,
    place: str,
    as_of: date,
    *,
    matchup: tuple[str, str] | None = None,
    question: Question = Question.HEAD_TO_HEAD,
    subject: str | None = None,
    settings: TrendSettings | None = None,
) -> Trend:
    """The trend from the first poll's end date to `as_of`, for one matchup (chosen as `average` chooses it).

    A day's status, counts and newest poll describe the 30 days before it, as in `average`. A day with no poll in those
    30 days is "stale" with no number.
    """
    settings = settings or TrendSettings()
    chosen = usable(polls, office, place, as_of, question, subject)
    groups = by_matchup(chosen)
    key = matchup or (choose_matchup(groups, as_of) if groups else None)
    by_pollster = _separate_polls(groups.get(key, []))
    used = [(poll, house) for house, group in enumerate(by_pollster.values()) for poll in group]
    empty = PollAverage(office, place, as_of, PollStatus.NONE, None, None, 0, 0, None, METHOD, key)
    if not used:
        internals = [p.end_date for p in groups.get(key, [])]
        only = replace(empty, status=PollStatus.STALE, newest_end_date=max(internals)) if internals else empty
        return Trend((only,), ())

    first_day = min(p.end_date for p, _ in used)
    observations = []
    for (poll, house), size in zip(used, samples([p for p, _ in used]), strict=True):
        first, second = sides(poll)
        variance = sampling_sd(first.pct, second.pct, size, settings.design_effect) ** 2 + settings.poll_sd**2
        observations.append(((poll.end_date - first_day).days, house, poll_margin(poll), variance))
    count = (as_of - first_day).days + 1
    means, covs = _smooth(count, observations, len(by_pollster), settings)

    days = []
    for i in range(count):
        day = first_day + timedelta(days=i)
        window = in_window((p for p, _ in used), day)
        pollsters = len({p.pollster.strip().lower() for p in window})
        newest = max(p.end_date for p, _ in used if p.end_date <= day)
        base = replace(empty, as_of=day, polls=len(window), pollsters=pollsters, newest_end_date=newest)
        if not window:
            days.append(replace(base, status=PollStatus.STALE))
            continue
        status = PollStatus.AVERAGE if pollsters >= MIN_POLLSTERS else PollStatus.TOO_FEW
        days.append(replace(base, status=status, margin=float(means[i, 0]), sd=float(np.sqrt(covs[i, 0, 0]))))
    houses = tuple(
        HouseEffect(group[0].pollster, float(means[-1, i + 1]), float(np.sqrt(covs[-1, i + 1, i + 1])), len(group))
        for i, group in enumerate(by_pollster.values())
    )
    return Trend(tuple(days), houses)


def trend(polls: Iterable[Poll], office: Office, place: str, as_of: date, **options) -> tuple[PollAverage, ...]:
    """One `PollAverage` per day, oldest first. Options as in `fit_trend`."""
    return fit_trend(polls, office, place, as_of, **options).days


def trend_average(polls: Iterable[Poll], office: Office, place: str, as_of: date, **options) -> PollAverage:
    """The trend's value on `as_of`, from polls that had ended by then. Takes `average`'s place in a run."""
    return trend(polls, office, place, as_of, **options)[-1]
