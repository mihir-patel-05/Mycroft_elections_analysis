"""Past Senate and House races as the models learn from them: what was known before each one, and what happened.

What a race is compared with:
- the state's **relative lean**: its presidential margin minus the nation's. In a midterm, from earlier elections.
- the seat's **past**: its last margin, minus the House national margin and the state's relative lean that year.
- the **incumbent**, if they are running: +1 for a Democrat, -1 for a Republican, 0 for an open seat.

Rules, the same for both parties:
- An independent who won counts as the party they sit with. That race is not used to fit the model, because it had three
  sides; as a seat's past margin it is the independent against the other party.
- Fitting leaves out races with no two-party margin (uncontested, two candidates of one party, a losing independent
  against one party), open primaries (Louisiana, Texas in 2006, Georgia's 2020 special) and ranked choice. They are
  counted.
- Where a race went to a runoff between the parties, the runoff is the result.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date

import polars as pl

from whitehall.common.results import national_margins, two_party_margin
from whitehall.common.types import Office
from whitehall.congress.lines import LINES_CHECKED_FROM, same_lines
from whitehall.congress.names import same_person
from whitehall.congress.tables import OTHER_PARTY, Independent, Tables, election_day

SIGN = {"D": 1, "R": -1, None: 0}
LATEST_LEAN_WEIGHT = 0.75
"""A midterm's lean: this much of the last presidential election, the rest of the one before."""


@dataclass(frozen=True)
class Race:
    """One past race for one seat, after its last round."""

    office: Office
    year: int
    place: str
    special: bool
    seat: str
    """ "PA-3" (class) or "PA-07" (district)."""
    margin: float | None
    winner: str | None
    winner_name: str | None
    ballot: dict[str, tuple[str, ...]]
    """Leading names by party. An independent is listed under the party they sit with."""
    left_out: str | None
    """Why the fit leaves it out; None when it is used."""
    past_ok: bool
    """Its margin can stand as the seat's past margin."""

    @property
    def state(self) -> str:
        return self.place[:2]


@dataclass(frozen=True)
class Seat:
    """One seat in the election being forecast, with only what is known before it."""

    office: Office
    place: str
    special: bool
    seat: str
    holder: str | None
    """The party holding it."""
    incumbent: str | None
    running: str
    """running, retiring (an open seat) or unknown."""
    elected: bool
    """The incumbent has won this seat before. False for one appointed since."""
    past: float | None
    past_incumbent: int
    last_margin: float | None
    """The last margin as it was, for the "same as last time" rival."""
    evidence: str
    """past_margin: the last race gives a margin. no_margin: it doesn't. none: not enough to forecast."""
    reason: str | None = None
    """Why it can't be forecast, or what is missing from a forecast that could be made."""

    @property
    def state(self) -> str:
        return self.place[:2]


@dataclass(frozen=True)
class Row:
    """One past race the model learns from: the seat as it stood, and its result."""

    year: int
    seat: Seat
    lean: float
    margin: float


def senate_class(year: int) -> int:
    """The class of the regular Senate elections in a year."""
    return {2: 1, 4: 2, 0: 3}[year % 6]


def _open_primary(office: str, state: str, year: int, special: bool) -> str | None:
    """Every party on one ballot, so a party's total is not one candidate's."""
    if state == "LA" and 1978 <= year <= 2024 and year not in (2008, 2010):
        return "open primary"
    if office == "HOUSE" and special:
        return "open primary"  # Texas's court-ordered 1996 and 2006 races, for full terms, are filed as special
    if office == "SENATE" and special and (year, state) in ((2008, "MS"), (2018, "MS"), (2020, "GA")):
        return "open primary"
    return None


def _ranked_choice(state: str, year: int) -> bool:
    return (state == "ME" and year >= 2018) or (state == "AK" and year >= 2022)


def _last_round(rows: list[dict]) -> dict:
    """The runoff if there was one, then a regular race before one filed as special."""
    return min(rows, key=lambda r: (r["stage"] != "RUNOFF", r["special"]))


def _winner(row: dict, seat: str, independent: Independent | None, ranked: bool, tables: Tables) -> str | None:
    """Whoever then took the seat, or the most votes when our table of who served doesn't say."""
    if independent:
        return independent.caucus
    took_it = tables.holder_on(seat, date(row["year"] + 1, 2, 1))
    if took_it and took_it.caucus and same_person(row[f"name_{took_it.caucus.lower()}"], took_it.last, took_it.given):
        return took_it.caucus
    d, r, o = (row[f"votes_{p}"] for p in "dro")
    if d is None and r is None:  # unopposed and not counted, so only one name was filed
        named = [p for p, k in (("D", "name_d"), ("R", "name_r")) if row[k]]
        return named[0] if len(named) == 1 else None
    if max(d or 0, r or 0) <= (o or 0):
        return None  # maybe an independent, whose caucus nobody has recorded
    if ranked and max(d or 0, r or 0) * 2 <= (d or 0) + (r or 0) + (o or 0):
        # Later rounds decided it, and we hold only the first.
        return tables.ranked_choice.get((row["year"], row["place"]))
    return "D" if (d or 0) > (r or 0) else "R"


def races(results: pl.DataFrame, office: Office, tables: Tables, before_year: int | None = None) -> list[Race]:
    """Every race for the office, oldest first, one per seat and election."""
    frame = results.filter(pl.col("office") == str(office))
    if before_year is not None:
        frame = frame.filter(pl.col("year") < before_year)
    groups: dict[tuple[int, str, str], list[dict]] = defaultdict(list)
    for row in frame.to_dicts():
        year, place = row["year"], row["place"]
        if office == Office.HOUSE:
            seat = place
        else:
            special = row["special"] and (year, row["state"]) in tables.special_class
            seat = f"{place}-{tables.special_class[(year, row['state'])] if special else senate_class(year)}"
            if row["special"] and not special and year >= 2026:
                seat = _special_seat(place, year, tables)
        groups[(year, place, seat)].append(row)
    return [_race(office, year, place, seat, rows, tables) for (year, place, seat), rows in sorted(groups.items())]


def _special_seat(state: str, year: int, tables: Tables) -> str:
    """A special newer than our table: the state's seat that isn't up anyway, and whose senator was appointed."""
    for c in (1, 2, 3):
        held = tables.holder_on(f"{state}-{c}", election_day(year))
        if c != senate_class(year) and held and held.appointed:
            return held.seat
    return f"{state}-special"


def _race(office: Office, year: int, place: str, seat: str, rows: list[dict], tables: Tables) -> Race:
    row = _last_round(rows)
    state = row["state"]
    ranked = _ranked_choice(state, year)
    independent = tables.independents.get((year, place, row["special"]))
    winner = _winner(row, seat, independent, ranked, tables)
    ballot = {p: tuple({r[k] for r in rows if r[k]}) for p, k in (("D", "name_d"), ("R", "name_r"))}
    margin = row["margin"]
    if independent:
        other = OTHER_PARTY[independent.caucus]
        votes = {independent.caucus: independent.votes, other: row[f"votes_{other.lower()}"]}
        margin = two_party_margin(votes["D"], votes["R"])
        ballot[independent.caucus] = (*ballot[independent.caucus], independent.name)
    if winner and margin is not None and margin * SIGN[winner] < 0 and not ranked:
        margin = None  # the file has the votes the wrong way round, as for Wyoming's Senate race in 1978
    one_ballot = _open_primary(str(office), state, year, any(r["special"] for r in rows))
    left_out = (
        "independent winner" if independent
        else "no two-party margin" if margin is None
        else one_ballot if one_ballot
        else "ranked choice" if ranked
        else None
    )  # fmt: skip
    name = independent.name if independent else row[f"name_{winner.lower()}"] if winner else None
    # Maine's parties still pick one nominee each, so its first round is a fair two-party margin. Alaska's don't.
    past_ok = margin is not None and not one_ballot and not (ranked and state == "AK")
    return Race(office, year, place, row["special"], seat, margin, winner, name, ballot, left_out, past_ok)


def house_national(results: pl.DataFrame, before_year: int | None = None) -> dict[int, float]:
    """The national House vote by year, two-party points: every counted vote, uncontested seats included."""
    frame = results.filter(pl.col("office") == "HOUSE")
    if before_year is not None:
        frame = frame.filter(pl.col("year") < before_year)
    groups: dict[tuple[int, str], list[dict]] = defaultdict(list)
    for row in frame.select("year", "place", "special", "stage", "votes_d", "votes_r").to_dicts():
        groups[(row["year"], row["place"])].append(row)
    d: Counter[int] = Counter()
    r: Counter[int] = Counter()
    for (year, _), rows in groups.items():
        last = _last_round(rows)
        d[year] += last["votes_d"] or 0
        r[year] += last["votes_r"] or 0
    return {y: 100 * (d[y] - r[y]) / (d[y] + r[y]) for y in sorted(d)}


class Leans:
    """Each state's presidential margin minus the nation's, by year."""

    def __init__(self, results: pl.DataFrame) -> None:
        self.national = national_margins(results)
        states = results.filter(pl.col("office") == "PRESIDENT", pl.col("place").str.len_chars() == 2)
        self.actual = {
            (y, s): m - self.national[y] for y, s, m in states.select("year", "state", "margin").iter_rows() if m
        }

    def before(self, state: str, year: int) -> float | None:
        """From the last two presidential elections before `year`."""
        last = [y for y in sorted(self.national) if y < year and (y, state) in self.actual][-2:]
        if not last:
            return None
        if len(last) == 1:
            return self.actual[(last[0], state)]
        old, new = (self.actual[(y, state)] for y in last)
        return LATEST_LEAN_WEIGHT * new + (1 - LATEST_LEAN_WEIGHT) * old

    def of(self, state: str, year: int) -> float | None:
        """That year's own presidential result, or the earlier ones in a midterm."""
        return self.actual.get((year, state)) if year % 4 == 0 else self.before(state, year)


class History:
    """Everything before one election, ready to describe the seats in it."""

    def __init__(self, results: pl.DataFrame, office: Office, tables: Tables) -> None:
        self.office, self.tables = office, tables
        self.races = races(results, office, tables)
        self.leans = Leans(results)
        self.house = house_national(results)
        self.by_seat: dict[str, list[Race]] = defaultdict(list)
        for race in self.races:
            self.by_seat[race.seat].append(race)

    def last_race(self, seat: str, year: int) -> Race | None:
        """The seat's last race before `year`. For the House, only the election just before, on the same lines."""
        earlier = [r for r in self.by_seat.get(seat, ()) if r.year < year]
        if not earlier:
            return None
        last = earlier[-1]
        if self.office == Office.HOUSE and not (
            last.year == year - 2 and same_lines(last.state, last.year, year, last.place.endswith("-00"))
        ):
            return None
        return last

    def incumbent(self, seat: str, year: int) -> tuple[str, str, str | None, bool] | None:
        """(last name, given names, party, has won this seat) of whoever held the seat on election day.

        From the table of who served. After the table ends, from who won the seat last.
        """
        day = election_day(year)
        won = [r for r in self.by_seat.get(seat, ()) if r.year < year]
        if held := self.tables.holder_on(seat, day):
            elected = any(r.year >= held.start.year and election_day(r.year) >= held.start for r in won)
            return held.last, held.given, held.caucus, elected or not held.appointed
        ends = [h.end for h in self.tables.holders.get(seat, ())]
        if won and won[-1].winner_name and (not ends or max(ends) < day) and year - won[-1].year <= 6:
            given, _, last = " ".join(won[-1].winner_name.replace(",", " ").split()).rpartition(" ")
            return last, given, won[-1].winner, True
        return None

    def incumbent_side(self, race: Race) -> tuple[int, bool]:
        """(+1, -1 or 0 for the incumbent on the ballot, whether they had won the seat before)."""
        held = self.incumbent(race.seat, race.year)
        if not held:
            return 0, True
        last, given, caucus, elected = held
        won = [r for r in self.by_seat[race.seat] if r.year < race.year]
        same_as_before = won[-1].winner_name if won and elected and self._took_seat(won[-1]) == (last, given) else None
        for party in sorted(race.ballot, key=lambda p: p != caucus):
            if any(name == same_as_before or same_person(name, last, given) for name in race.ballot[party]):
                return SIGN[party], elected
        return 0, elected

    def last_party(self, seat: str, year: int) -> str | None:
        """For a seat that is vacant, or held by someone who sits with neither party: the last party that had it."""
        served = [h for h in self.tables.holders.get(seat, ()) if h.start <= election_day(year) and h.caucus]
        return served[-1].caucus if served else None

    def _took_seat(self, race: Race) -> tuple[str, str] | None:
        held = self.tables.holder_on(race.seat, date(race.year + 1, 2, 1))
        return (held.last, held.given) if held else None

    def seat(self, race: Race) -> Seat:
        """A past race as it looked before election day: nothing here comes from its own votes."""
        side, elected = self.incumbent_side(race)
        held = self.incumbent(race.seat, race.year)
        party = {1: "D", -1: "R"}.get(side) or (held[2] if held else None) or self.last_party(race.seat, race.year)
        name = f"{held[1].split()[0]} {held[0]}" if held and held[1] else None
        running = "running" if side else "retiring"
        return self.describe(race.place, race.special, race.seat, race.year, party, name, running, elected)

    def describe(
        self, place: str, special: bool, seat: str, year: int, holder: str | None, name: str | None, running: str,
        elected: bool, note: str | None = None,
    ) -> Seat:  # fmt: skip
        """`note` says the seat's last race is missing from our results, so an older one doesn't stand in for it."""
        last = self.last_race(seat, year)
        if self.office == Office.SENATE and last and year - last.year > 6:
            last, note = None, f"We don't hold this seat's last result, only {last.year}'s, so no past margin is used."
        past, side, last_margin = None, 0, None
        if last and last.past_ok and last.margin is not None and not note:
            lean, nation = self.leans.of(last.state, last.year), self.house.get(last.year)
            if lean is not None and nation is not None:
                past, side, last_margin = last.margin - nation - lean, self.incumbent_side(last)[0], last.margin
        evidence, reason = ("past_margin" if past is not None else "no_margin"), note
        if self.office == Office.HOUSE and last is None:
            evidence, reason = "none", self._why_no_past(place, year)
        elif holder is None:
            evidence, reason = "none", "We don't know which party holds this seat."
        return Seat(
            self.office, place, special, seat, holder, name, running, elected, past, side, last_margin, evidence, reason
        )

    def _why_no_past(self, place: str, year: int) -> str:
        if not any(r.year == year - 2 and r.place == place for r in self.by_seat.get(place, ())):
            return f"We don't have this district's {year - 2} result."
        return f"This district's lines changed after {year - 2}, and we have no past votes on the new ones."

    def rows(self, before_year: int) -> tuple[list[Row], Counter[str]]:
        """What the model may learn from, and why the rest is left out."""
        out: list[Row] = []
        why: Counter[str] = Counter()
        for race in self.races:
            if race.year >= before_year:
                continue
            lean = self.leans.of(race.state, race.year)
            seat = self.seat(race)
            if self.office == Office.HOUSE and race.year <= LINES_CHECKED_FROM:
                why["new or unchecked lines"] += 1
            elif race.left_out:
                why[race.left_out] += 1
            elif seat.evidence == "none":
                why["new or unchecked lines" if self.office == Office.HOUSE else "holder unknown"] += 1
            elif lean is None or race.margin is None:
                why["no earlier presidential election"] += 1
            else:
                out.append(Row(race.year, seat, lean, race.margin))
        return out, why
