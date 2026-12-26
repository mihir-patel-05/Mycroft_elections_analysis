"""Model 6: how a named nominee might run compared with a generic one of their party.

The only evidence is a comparison inside one survey. If the same people were asked about A against X and B against X,
the gap between the two answers says how A compares with B. Whatever else is true of that survey (its date, its
pollster's lean, the mood of the country) is in both answers and drops out. Primary polls are not evidence here.

As one linear model, solved exactly:

    margin of (d, r) in survey s = survey's own level + effect of d - effect of r + noise

- **The level** is free for every set of matchups linked by a shared opponent, so A-X and B-Y in one survey teach
  nothing: they have no opponent in common.
- **Shared respondents** make a survey's answers move together. The part they share goes into the level; the noise left
  is the sampling variance times (1 - `shared_answers`).
- **One pollster's repeats** are not independent: each pollster gets its own small error for each nominee.
- **Every effect starts at 0**, give or take `effect_sd`. That is also what pins the effects down, since polls only
  compare nominees with each other: if everybody tested is stronger than a generic nominee, this can't tell. A survey
  that also tests an unnamed nominee can, because its effect is 0 by definition.

Every poll-based effect is `published=False`. An effect has to beat "no effect" in backtests first (R7), and we hold no
historical head-to-head polls to run that test on. Until then the site uses 0 with a wider range.
"""

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from math import hypot

import numpy as np

from whitehall.common.places import UNITS, state_of
from whitehall.common.types import Evidence, NomineeEffect, Office
from whitehall.polls.average import samples
from whitehall.polls.reading import (
    GENERIC,
    POPULATION_RANK,
    answer_key,
    matchup,
    poll_margin,
    sampling_sd,
    separate_waves,
    side_of,
    sides,
)
from whitehall.polls.types import Poll, PollAnswer, Question

METHOD = "nominee-effects-v1"
_FREE = 1e6
"""The variance of an unknown we know nothing about, in squared points."""


@dataclass(frozen=True)
class EffectSettings:
    """Points of two-party margin. UNTESTED starting points: we hold no historical head-to-head polls."""

    effect_sd: float = 1.5
    """How far nominees really differ from a generic one. Small, so it takes many polls to move an effect off 0."""
    pollster_sd: float = 1.5
    """How far one pollster's surveys keep misjudging one nominee."""
    shared_answers: float = 0.75
    """The correlation between two matchups asked of the same people. Most answer by party whoever is named."""
    design_effect: float = 1.3
    max_age_days: int = 365
    """Older surveys are left out: people's views of a nominee change."""
    good_polls: int = 5
    good_pollsters: int = 3
    """Evidence is "good" from this many surveys and pollsters, "thin" below either, "none" without a comparison."""


@dataclass(frozen=True)
class FieldMember:
    """Someone who could be nominated."""

    key: str
    party: str
    """"D" or "R"."""
    home_state: str | None = None
    also_known_as: tuple[str, ...] = ()
    """Other keys the polls use for this person: an FEC id, or "name:" and the answer in lower case."""


@dataclass(frozen=True)
class _Matchup:
    survey: int
    """Matchups with the same number share a level."""
    pollster: str
    place: str
    nominees: tuple[str, str]
    margin: float
    variance: float


def under_field_keys(polls: Iterable[Poll], field: Sequence[FieldMember]) -> list[Poll]:
    """The same polls with every known spelling of a person replaced by their key in the field."""
    names = {(m.party, other): m.key for m in field for other in m.also_known_as}

    def rename(a: PollAnswer) -> PollAnswer:
        return a._replace(candidate_key=names.get((side_of(a.party), answer_key(a)), a.candidate_key))

    return [replace(p, answers=tuple(map(rename, p.answers))) for p in polls]


def _surveys(polls: Iterable[Poll], as_of: date, settings: EffectSettings) -> list[list[Poll]]:
    """Head-to-heads for president grouped by survey: one pollster, place, set of dates and population."""
    oldest = as_of - timedelta(days=settings.max_age_days)
    groups: dict[tuple, dict[str, list[Poll]]] = defaultdict(lambda: defaultdict(list))
    for p in polls:
        head_to_head = p.office == Office.PRESIDENT and p.question == Question.HEAD_TO_HEAD and matchup(p)
        if head_to_head and not p.is_internal and oldest <= p.end_date <= as_of:
            groups[p.pollster.strip().lower(), p.place, p.start_date, p.end_date][p.population].append(p)

    surveys = defaultdict(list)
    for (pollster, place, *_), populations in groups.items():
        # The same people reported twice, as likely and as registered voters, are one survey.
        fullest = min(populations, key=lambda k: (-len(populations[k]), POPULATION_RANK.get(k, 9), k))
        best: dict[tuple[str, str], Poll] = {}
        # Asked with and without third parties: keep the version with fewer names, to compare like with like.
        for p in sorted(populations[fullest], key=lambda p: (len(p.answers), p.id)):
            best.setdefault(matchup(p), p)
        surveys[pollster, place].append(list(best.values()))
    return [s for group in surveys.values() for s in separate_waves(group, lambda survey: survey[0])]


def _linked(survey: list[Poll]) -> list[list[Poll]]:
    """The survey's matchups split into sets joined by a shared opponent."""
    sets: list[tuple[set, list[Poll]]] = []
    for p in survey:
        d, r = matchup(p)
        names, members = {("D", d), ("R", r)}, [p]
        apart = []
        for other_names, other_members in sets:
            if names & other_names:
                names |= other_names
                members = other_members + members
            else:
                apart.append((other_names, other_members))
        sets = [*apart, (names, members)]
    return [members for _, members in sets if len(members) > 1]


def _matchups(polls: Iterable[Poll], as_of: date, settings: EffectSettings) -> list[_Matchup]:
    rows = []
    linked = [group for survey in _surveys(polls, as_of, settings) for group in _linked(survey)]
    for number, group in enumerate(linked):
        for p, sample in zip(group, samples(group), strict=True):
            first, second = sides(p)
            variance = sampling_sd(first.pct, second.pct, sample, settings.design_effect) ** 2
            rows.append(
                _Matchup(
                    number,
                    p.pollster.strip().lower(),
                    p.place,
                    matchup(p),
                    poll_margin(p),
                    variance * (1 - settings.shared_answers),
                )
            )
    return rows


def _solve(
    rows: Sequence[_Matchup],
    homes: dict[tuple[str, str], str | None],
    home_effects: Mapping[str, tuple[float, float]],
    settings,
) -> dict[tuple[str, str], tuple[float, float]]:
    """Each tested nominee's effect and sd, by (party, key). Positive is better for that person, whichever party."""
    column: dict[tuple, int] = {}
    start: list[tuple[float, float]] = []
    entries: list[tuple[int, int, float]] = []

    def add(row: int, unknown: tuple, sign: float, mean: float, variance: float) -> None:
        if unknown not in column:
            column[unknown] = len(start)
            start.append((mean, variance))
        entries.append((row, column[unknown], sign))

    for i, row in enumerate(rows):
        add(i, ("level", row.survey), 1, 0, _FREE)
        for party, key, sign in zip("DR", row.nominees, (1, -1), strict=True):
            if key == GENERIC:
                continue
            add(i, ("effect", party, key), sign, 0, settings.effect_sd**2)
            add(i, ("pollster", row.pollster, party, key), sign, 0, settings.pollster_sd**2)
            if row.place != "US" and (home := homes.get((party, key))) == state_of(row.place):
                # The home state's own bonus is measured elsewhere; here it only has to be kept out of the effect.
                bonus, sd = home_effects[home]
                add(i, ("home", party, key), sign, bonus, max(sd, 1e-3) ** 2)

    design = np.zeros((len(rows), len(start)))
    for i, j, sign in entries:
        design[i, j] += sign
    means, variances = np.array(start).T
    weights = 1 / np.array([r.variance for r in rows])
    cov = np.linalg.inv(design.T @ (design * weights[:, None]) + np.diag(1 / variances))
    solution = cov @ (design.T @ (weights * np.array([r.margin for r in rows])) + means / variances)
    return {
        (u[1], u[2]): (float(solution[j]), float(np.sqrt(cov[j, j]))) for u, j in column.items() if u[0] == "effect"
    }


def effects(
    polls: Iterable[Poll],
    field: Sequence[FieldMember],
    home_effects: Mapping[str, tuple[float, float]],
    *,
    as_of: date,
    publish: bool = False,
    settings: EffectSettings | None = None,
) -> list[NomineeEffect]:
    """One effect for everyone in `field`, in its order, by one formula.

    `home_effects` is the home-state bonus and its sd for a nominee from each state (`lean.home_state`). It depends on
    the state's size, never on the person. Someone no survey compares with another nominee of their party gets 0
    with the starting sd. Leave `publish` off until a backtest says the poll-based effects beat 0.
    """
    settings = settings or EffectSettings()
    if wrong := [m.key for m in field if m.party not in ("D", "R")]:
        raise ValueError(f"Nominee effects are for the two major parties: {wrong}")
    homes = {(m.party, m.key): m.home_state for m in field}
    rows = _matchups(under_field_keys(polls, field), as_of, settings)
    solved = _solve(rows, homes, home_effects, settings) if rows else {}

    in_survey: dict[tuple[str, int], set[str]] = defaultdict(set)
    for row in rows:
        for party, key in zip("DR", row.nominees, strict=True):
            in_survey[party, row.survey].add(key)
    compared: dict[tuple[str, str], list[_Matchup]] = defaultdict(list)
    for row in rows:
        for party, key in zip("DR", row.nominees, strict=True):
            if len(in_survey[party, row.survey]) > 1:
                compared[party, key].append(row)

    result = []
    for m in field:
        seen = compared.get((m.party, m.key), [])
        surveys, pollsters = len({r.survey for r in seen}), len({r.pollster for r in seen})
        effect, sd = solved[m.party, m.key] if seen else (0.0, settings.effect_sd)
        evidence = Evidence.NONE
        if seen:
            good = surveys >= settings.good_polls and pollsters >= settings.good_pollsters
            evidence = Evidence.GOOD if good else Evidence.THIN
        result.append(
            NomineeEffect(
                candidate_key=m.key,
                party=m.party,
                effect=effect,
                sd=sd,
                evidence=evidence,
                polls=surveys,
                pollsters=pollsters,
                home_state=m.home_state,
                home_state_effect=home_effects[m.home_state][0] if m.home_state else 0.0,
                published=publish and bool(seen),
                method=METHOD,
            )
        )
    return result


def matchup_shift(
    effects: Iterable[NomineeEffect],
    d_key: str | None,
    r_key: str | None,
    units: Sequence[str] = UNITS,
    use_unpublished: bool = False,
    *,
    home_effects: Mapping[str, tuple[float, float]] | None = None,
    settings: EffectSettings | None = None,
) -> tuple[dict[str, float], dict[str, float]]:
    """What naming these two adds to the generic margin in each unit, and the extra sd, as `forecast.president.draw`
    takes them: generic + D's effect - R's.

    None is a generic nominee, who adds nothing to either. An effect that isn't published counts as 0 with the starting
    sd, unless `use_unpublished`. The home-state bonus applies in that state (and its districts) only; `home_effects`
    gives its sd. The extra error is one error shared by every unit, not a new draw in each.
    """
    settings = settings or EffectSettings()
    known = {(e.party, e.candidate_key): e for e in effects}
    shift, variance = np.zeros(len(units)), np.zeros(len(units))
    for party, key, sign in (("D", d_key, 1), ("R", r_key, -1)):
        if key is None or key == GENERIC:
            continue
        if (party, key) not in known:
            raise KeyError(f"No effect for {key} ({party})")
        e = known[party, key]
        effect, sd = (e.effect, e.sd) if e.published or use_unpublished else (0.0, settings.effect_sd)
        home_sd = home_effects[e.home_state][1] if home_effects and e.home_state else 0.0
        at_home = np.array([e.home_state is not None and state_of(u) == e.home_state for u in units], dtype=bool)
        shift += sign * (effect + at_home * e.home_state_effect)
        variance += np.where(at_home, hypot(sd, home_sd), sd) ** 2
    return dict(zip(units, shift.tolist(), strict=True)), dict(zip(units, np.sqrt(variance).tolist(), strict=True))
