"""What the models read from Postgres. Nothing here writes: every connection is opened read-only.

    MODELS_DATABASE_URL         the main database: results, economy, the presidential field
    MODELS_POLLS_DATABASE_URL   the polls database

Give each the `models_reader` role (models/sql/roles.sql).
"""

import logging
import os
from collections import defaultdict
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from datetime import date
from itertools import groupby

import polars as pl
import psycopg
from psycopg.rows import dict_row

from whitehall.common.results import SCHEMA, _race_rows
from whitehall.common.types import Office
from whitehall.polls.types import Poll, PollAnswer, Question

log = logging.getLogger(__name__)

MAIN_URL = "MODELS_DATABASE_URL"
POLLS_URL = "MODELS_POLLS_DATABASE_URL"

# Keys of indicator_series (backend/src/services/fred/series-catalog.ts). The site stores real GDP as its growth over
# the quarter before, at an annual rate. The level (GDPC1) isn't stored.
GDP_GROWTH = "fred.A191RL1Q225SBEA"

CURRENT_YEAR = 2026
# These three follow backend/src/features/history/results-2026.ts and election-results/final-status.ts.
SENATE_SPECIALS_2026 = {"FL", "OH"}
RANKED_CHOICE_STATES = {"AK", "ME"}
STABLE_AFTER_HOURS = 72
OFFICES = {"US_SENATE": "SENATE", "US_HOUSE": "HOUSE"}


@contextmanager
def read_only(url: str | None = None, *, env: str = MAIN_URL) -> Iterator[psycopg.Connection]:
    """One read-only transaction, so every table is read as it was at the same moment."""
    url = url or os.environ.get(env)
    if not url:
        raise RuntimeError(f"{env} is not set")
    with psycopg.connect(url, application_name="whitehall-models") as conn:
        conn.read_only = True
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        yield conn


def _frame(rows: list[dict]) -> pl.DataFrame:
    return pl.DataFrame(rows, schema=SCHEMA).sort("office", "year", "place", "special", "stage")


def past_results(conn: psycopg.Connection) -> pl.DataFrame:
    """1976 to 2024 from historical_results: the same frame as results.results_from_files()."""
    races = conn.execute(
        """SELECT office::text, year, place_id, special, stage::text, party::text, candidate_name, votes
           FROM historical_results WHERE geography <> 'COUNTY'
           ORDER BY office::text, year, place_id, special, stage::text, votes DESC NULLS LAST, candidate_name"""
    ).fetchall()
    rows: list[dict] = []
    for (office, year, place, special, stage), group in groupby(races, key=lambda row: row[:5]):
        candidates = [{"party": party, "name": name, "votes": votes} for *_, party, name, votes in group]
        [row] = _race_rows(office, year, place, [{"special": special, "stage": stage, "candidates": candidates}])
        if office == "PRESIDENT" and row["votes_o"] is None:
            # The source lists everyone who got a vote for president, so nobody listed is a true 0.
            row["votes_o"] = 0
        rows.append(row)
    return _frame(rows)


def _contest_unit(district: str | None, units: list[dict]) -> dict | None:
    """The unit that holds the whole race: its district's, else the only one at the top. None when neither is clear."""
    for unit in units:
        if district and unit["geography_unit_id"] == district:
            return unit
    ids = {unit["reporting_unit_id"] for unit in units}
    roots = [unit for unit in units if unit["parent_id"] not in ids]
    return roots[0] if len(roots) == 1 else None


def results_2026(conn: psycopg.Connection, providers: Sequence[str] | None = None) -> pl.DataFrame:
    """The 2026 Senate and House results, by the rules the site shows them by (results-2026.ts, read-model.ts).

    - Published numbers from a live, enabled source. Mock and test data never count. `providers` narrows the sources,
      as RESULTS_PROVIDER_ENABLED_IDS does for the API.
    - A race whose stored numbers contradict each other is left out, with a warning.
    - 0 votes in a whole race is a count that hasn't come, so its votes are null. So are those of a race still being
      counted: one that isn't complete or certified and changed in the last 72 hours (final-status.ts).
    - A race decided in a runoff has two rows, GENERAL and RUNOFF. One still waiting for its runoff has the first round.
    - Alaska and Maine have first-choice votes, before the ranked-choice count.
    """
    cursor = conn.cursor(row_factory=dict_row)
    contests = cursor.execute(
        """SELECT c.id, c.office, COALESCE(g.state_code, c.state_code) AS state, c.district_code,
                  c.election_district_id, s.id AS snapshot_id,
                  s.certification = 'CERTIFIED' AND s.reporting_status <> 'COMPLETE' AND NOT EXISTS (
                    SELECT 1 FROM certification_events e WHERE e.contest_id = c.id AND e.certification = 'CERTIFIED'
                  ) AS contradicts,
                  s.reporting_status = 'COMPLETE' OR s.certification = 'CERTIFIED'
                    OR EXISTS (SELECT 1 FROM certification_events e
                               WHERE e.contest_id = c.id AND e.certification = 'CERTIFIED')
                    OR COALESCE(s.count_changed_at, s.published_at, s.received_at)
                       <= (now() AT TIME ZONE 'UTC') - make_interval(hours => %(stable_hours)s) AS settled
           FROM contests c
           JOIN election_events ee ON ee.id = c.election_event_id
           JOIN data_sources d ON d.id = c.source_id
           JOIN result_snapshots s ON s.id = c.current_snapshot_id
           LEFT JOIN geography_units g ON g.id = c.election_district_id
           WHERE ee.cycle = %(year)s AND c.office = ANY (%(offices)s)
             AND d.is_enabled AND NOT d.is_mock AND d.type <> 'MOCK_FIXTURE'
             AND (%(providers)s::text[] IS NULL OR d.key = ANY (%(providers)s))
             AND s.publication_status = 'PUBLISHED' AND s.reporting_status <> 'UNAVAILABLE'
             AND NOT s.is_mock AND NOT s.is_test_data
             AND (c.office = 'US_SENATE' OR c.district_code IS NOT NULL)
           ORDER BY c.id""",
        {
            "year": CURRENT_YEAR,
            "stable_hours": STABLE_AFTER_HOURS,
            "offices": list(OFFICES),
            "providers": None if providers is None else list(providers),
        },
    ).fetchall()
    units = defaultdict(list)
    for unit in cursor.execute(
        """SELECT m.snapshot_id, m.reporting_unit_id, m.votes_counted, u.parent_id, u.geography_unit_id,
                  COALESCE(sum(v.votes), 0)::bigint AS listed
           FROM contest_metrics m
           JOIN reporting_units u ON u.id = m.reporting_unit_id
           LEFT JOIN candidate_votes v
             ON v.snapshot_id = m.snapshot_id AND v.reporting_unit_id = m.reporting_unit_id AND v.vote_type = 'TOTAL'
           WHERE m.snapshot_id = ANY (%s) GROUP BY m.id, u.id""",
        [[contest["snapshot_id"] for contest in contests]],
    ):
        units[unit["snapshot_id"]].append(unit)

    rows: list[dict] = []
    left_out = []
    for contest in contests:
        mine = units[contest["snapshot_id"]]
        whole = _contest_unit(contest["election_district_id"], mine)
        more_than_all = any(u["votes_counted"] is not None and u["listed"] > u["votes_counted"] for u in mine)
        if whole is None or more_than_all or contest["contradicts"]:
            left_out.append(contest["id"])
            continue
        total = whole["listed"] if whole["votes_counted"] is None else whole["votes_counted"]
        final = total > 0 and contest["settled"] is True
        rows.extend(_rows_2026(cursor, contest, whole["reporting_unit_id"], counted=final))
    if left_out:
        log.warning("Left out %d races of 2026 whose stored numbers contradict each other: %s", len(left_out), left_out)
    return _frame(rows)


def _rows_2026(cursor: psycopg.Cursor, contest: dict, unit: str, *, counted: bool) -> list[dict]:
    candidates = cursor.execute(
        """SELECT COALESCE(c.ballot_name, p.display_name) AS name,
                  CASE WHEN party.abbreviation IN ('D', 'R') THEN party.abbreviation ELSE 'O' END AS party,
                  v.votes, r.votes AS final_votes
           FROM candidacies c
           JOIN people p ON p.id = c.person_id
           LEFT JOIN parties party ON party.id = c.party_id
           LEFT JOIN candidate_votes v
             ON v.candidacy_id = c.id AND v.snapshot_id = %s AND v.reporting_unit_id = %s AND v.vote_type = 'TOTAL'
           LEFT JOIN ranked_choice_rounds r ON r.candidacy_id = c.id AND r.contest_id = c.contest_id
           WHERE c.contest_id = %s AND (v.id IS NOT NULL OR c.ballot_status NOT IN ('WITHDRAWN', 'DISQUALIFIED'))
           ORDER BY v.votes DESC NULLS LAST, name""",
        [contest["snapshot_id"], unit, contest["id"]],
    ).fetchall()
    state = contest["state"]
    senate = contest["office"] == "US_SENATE"
    place = state if senate else f"{state}-{contest['district_code'].zfill(2)}"

    def race(stage: str, votes: list[tuple[dict, int | None]]) -> dict:
        people = [{"party": c["party"], "name": c["name"], "votes": n} for c, n in votes]
        return {"special": senate and state in SENATE_SPECIALS_2026, "stage": stage, "candidates": people}

    races = [race("GENERAL", [(c, c["votes"] if counted else None) for c in candidates])]
    finalists = [(c, c["final_votes"]) for c in candidates if c["final_votes"] is not None]
    # Where a race isn't counted by ranked choice, a recorded last round is a runoff.
    if finalists and state not in RANKED_CHOICE_STATES:
        races.append(race("RUNOFF", finalists))
    return _race_rows(OFFICES[contest["office"]], CURRENT_YEAR, place, races)


def polls(
    conn: psycopg.Connection,
    *,
    question: Question | None = None,
    subject: str | None = None,
    as_of: date | None = None,
) -> list[Poll]:
    """Published polls, newest first. Polls waiting for review and rejected ones are never read.

    `as_of` leaves out polls that ended later. It doesn't know which of the rest were still unreleased that day.
    """
    rows = conn.cursor(row_factory=dict_row).execute(
        """SELECT p.id, p.pollster, p.start_date, p.end_date, p.sample_size, p.population::text, p.is_internal,
                  p.partisan, p.office::text, p.race_code, p.state, p.poll_type, p.subject,
                  (SELECT json_agg(json_build_array(a.choice, a.pct, a.party, a.candidate_fec_id) ORDER BY a.sort_order)
                   FROM poll_answers a WHERE a.poll_id = p.id) AS answers
           FROM polls p
           WHERE p.status = 'PUBLISHED'
             AND CASE WHEN p.office IS NULL THEN p.poll_type = ANY (%(subjects)s) ELSE p.race_code IS NOT NULL END
             AND (%(question)s::text IS NULL
                  OR %(question)s = CASE WHEN p.office IS NULL THEN p.poll_type ELSE 'head-to-head' END)
             AND (%(subject)s::text IS NULL OR p.subject = %(subject)s)
             AND (%(as_of)s::date IS NULL OR p.end_date <= %(as_of)s)
           ORDER BY p.end_date DESC, p.pollster, p.id""",
        {
            "subjects": [q for q in Question if q is not Question.HEAD_TO_HEAD],
            "question": question,
            "subject": subject,
            "as_of": as_of,
        },
    )
    return [_poll(row) for row in rows]


def _poll(row: dict) -> Poll:
    if row["office"]:
        question, office = Question.HEAD_TO_HEAD, Office(row["office"])
        place = row["race_code"].removesuffix("-SEN")
    else:
        question = Question(row["poll_type"])
        office = Office.HOUSE if question is Question.GENERIC_BALLOT else Office.PRESIDENT
        place = row["state"] or "US"
    return Poll(
        id=row["id"],
        pollster=row["pollster"],
        start_date=row["start_date"],
        end_date=row["end_date"],
        sample_size=row["sample_size"],
        population=row["population"],
        is_internal=row["is_internal"],
        partisan=row["partisan"],
        office=office,
        place=place,
        answers=tuple(PollAnswer(choice, float(pct), party, key) for choice, pct, party, key in row["answers"] or ()),
        question=question,
        subject=row["subject"],
    )


def approval_polls(conn: psycopg.Connection, president: str, as_of: date | None = None) -> list[Poll]:
    """`president` as the source writes the name: "Donald Trump"."""
    return polls(conn, question=Question.APPROVAL, subject=president, as_of=as_of)


def generic_ballot_polls(conn: psycopg.Connection, cycle: int, as_of: date | None = None) -> list[Poll]:
    return polls(conn, question=Question.GENERIC_BALLOT, subject=str(cycle), as_of=as_of)


def indicator(conn: psycopg.Connection, key: str = GDP_GROWTH) -> pl.DataFrame:
    """One economic series, oldest first. Empty when it was never loaded.

    `period` is the first day of the quarter or month the value is about, which is months before anyone knew it.
    The values are today's, with every later revision.
    """
    rows = conn.execute(
        """SELECT o.observed_at, o.value::float8, o.fetched_at::date FROM indicator_observations o
           JOIN indicator_series s ON s.id = o.series_id WHERE s.key = %s ORDER BY o.observed_at""",
        [key],
    ).fetchall()
    return pl.DataFrame(rows, schema={"period": pl.Date, "value": pl.Float64, "fetched_on": pl.Date}, orient="row")


def presidential_field(conn: psycopg.Connection, cycle: int = 2028) -> pl.DataFrame:
    """Everyone the admins listed for the cycle, in the alphabetical order of their keys, whatever their status."""
    columns = ["key", "name", "party", "status", "status_date", "home_state", "fec_candidate_id"]
    rows = conn.execute(
        """SELECT key, name, party::text, status::text, status_date, home_state, fec_candidate_id
           FROM presidential_candidates WHERE cycle = %s ORDER BY key""",
        [cycle],
    ).fetchall()
    schema = {column: pl.Date if column == "status_date" else pl.String for column in columns}
    return pl.DataFrame(rows, schema=schema, orient="row")
