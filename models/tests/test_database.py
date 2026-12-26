import logging
from datetime import UTC, date, datetime, timedelta

import polars as pl
import psycopg
import pytest
from local_database import MAIN, POLLS, database_url, rolled_back

from whitehall.common import database
from whitehall.common.results import SCHEMA, results_from_files
from whitehall.common.types import Office
from whitehall.polls.types import PollAnswer, Question

pytestmark = pytest.mark.db


@pytest.fixture
def main():
    with rolled_back(MAIN) as conn:
        yield conn


@pytest.fixture
def polls_db():
    with rolled_back(POLLS) as conn:
        yield conn


def insert(conn: psycopg.Connection, table: str, **values) -> None:
    """One row, with the times Prisma would fill in."""
    has_updated_at = conn.execute(
        "SELECT 1 FROM information_schema.columns WHERE table_name = %s AND column_name = 'updated_at'", [table]
    ).fetchone()
    if has_updated_at:
        values["updated_at"] = "2026-11-28"
    columns, marks = ", ".join(values), ", ".join(["%s"] * len(values))
    conn.execute(f"INSERT INTO {table} ({columns}) VALUES ({marks})", list(values.values()))


def test_a_race_still_being_counted_has_no_votes(main):
    add_source(main)
    votes = {"Ann": ("D", 900), "Bob": ("R", 100)}
    now = datetime.now(UTC).replace(tzinfo=None)
    fresh, settled = now - timedelta(hours=71), now - timedelta(hours=73)
    add_race(main, "PA", "07", votes, reporting_status="PARTIAL", count_changed_at=fresh)
    add_race(main, "PA", "08", votes, reporting_status="PARTIAL", count_changed_at=settled)
    add_race(main, "PA", "10", votes, reporting_status="COMPLETE", count_changed_at=fresh)
    rows = {r["place"]: (r["votes_d"], r["margin"]) for r in database.results_2026(main).iter_rows(named=True)}
    assert rows == {"PA-07": (None, None), "PA-08": (900, 80.0), "PA-10": (900, 80.0)}


def test_past_results_equal_the_files():
    with database.read_only(database_url(MAIN)) as conn:
        stored = database.past_results(conn)
    assert not stored.is_empty(), "Load them first: npm run import:past-results -- --all (in backend/)"
    assert stored.equals(results_from_files())


def test_a_reader_can_not_write():
    with (
        database.read_only(database_url(MAIN)) as conn,
        pytest.raises(psycopg.errors.ReadOnlySqlTransaction),
    ):
        conn.execute("DELETE FROM historical_results")


def test_a_missing_address_is_said(monkeypatch):
    monkeypatch.delenv(database.MAIN_URL, raising=False)
    with pytest.raises(RuntimeError, match="MODELS_DATABASE_URL is not set"), database.read_only():
        pass


# 2026. Every candidate and number here is made up.


def add_source(conn, key="test-live", **changes):
    source = {"is_enabled": True, "is_mock": False, "type": "OTHER"} | changes
    insert(conn, "data_sources", id=key, key=key, name=key, attribution_text="Made up", **source)
    insert(
        conn, "election_events", id=f"{key}-event", name="Test", election_date="2026-11-03", type="GENERAL", cycle=2026
    )


def add_race(conn, state, district, votes, *, source="test-live", total=None, finals=None, metric=True, **snapshot):
    """`votes` is {name: (party, votes)}, with None for a candidate without a count."""
    race = f"{source}-{state}-{district or 'SEN'}"
    office = "US_HOUSE" if district else "US_SENATE"
    insert(
        conn,
        "contests",
        id=race,
        election_event_id=f"{source}-event",
        source_id=source,
        name=race,
        office=office,
        state_code=state,
        district_code=district,
    )
    state_of = {"publication_status": "PUBLISHED", "reporting_status": "COMPLETE"} | snapshot
    insert(conn, "result_snapshots", id=race, contest_id=race, source_id=source, payload_sha256=race, **state_of)
    insert(conn, "reporting_units", id=race, source_id=source, source_unit_id=race, name=race, type="STATE")
    insert(
        conn,
        "reporting_units",
        id=f"{race}-county",
        source_id=source,
        source_unit_id=f"{race}-county",
        name="A county",
        type="COUNTY",
        parent_id=race,
    )
    if metric:
        insert(conn, "contest_metrics", id=race, snapshot_id=race, reporting_unit_id=race, votes_counted=total)
        insert(
            conn,
            "contest_metrics",
            id=f"{race}-county",
            snapshot_id=race,
            reporting_unit_id=f"{race}-county",
            votes_counted=1,
        )
    for name, (party, count) in votes.items():
        candidacy = f"{race}-{name}"
        conn.execute(
            """INSERT INTO parties (id, name, abbreviation, source_code, updated_at)
               VALUES (%s, %s, %s, 'test', now()) ON CONFLICT DO NOTHING""",
            [f"test-{party}", f"Test {party}", party],
        )
        insert(conn, "people", id=candidacy, display_name=name, normalized_name=name.lower())
        insert(conn, "candidacies", id=candidacy, person_id=candidacy, contest_id=race, party_id=f"test-{party}")
        if count is not None:
            insert(
                conn,
                "candidate_votes",
                id=candidacy,
                snapshot_id=race,
                candidacy_id=candidacy,
                reporting_unit_id=race,
                votes=count,
            )
        if finals and name in finals:
            insert(
                conn,
                "ranked_choice_rounds",
                id=candidacy,
                contest_id=race,
                candidacy_id=candidacy,
                round=2,
                votes=finals[name],
                source_url="https://example.invalid",
            )
    conn.execute("UPDATE contests SET current_snapshot_id = %s WHERE id = %s", [race, race])


def seed_2026(conn) -> None:
    add_source(conn)
    add_race(conn, "PA", "7", {"Ann": ("D", 600), "Bob": ("R", 400), "Cy": ("L", 50)}, total=1050)
    add_race(conn, "FL", None, {"Dee": ("D", 10), "Eve": ("R", 30)})
    add_race(conn, "TX", "01", {"Flo": ("R", 0), "Gil": ("D", 0)}, reporting_status="PARTIAL")
    add_race(conn, "WY", "00", {"Hal": ("R", 90), "Ida": ("D", None)})
    add_race(conn, "GA", None, {"Jo": ("D", 48), "Kim": ("R", 49), "Lee": ("L", 3)}, finals={"Jo": 52, "Kim": 50})
    add_race(conn, "ME", "02", {"Max": ("D", 40), "Ned": ("R", 45), "Oz": ("I", 15)}, finals={"Max": 51, "Ned": 49})
    # None of these may count.
    add_race(conn, "OH", "01", {"Pat": ("D", 5), "Quy": ("R", 6)}, total=3)
    add_race(conn, "OH", "02", {"Pat": ("D", 5), "Quy": ("R", 6)}, metric=False)
    add_race(
        conn, "OH", "03", {"Pat": ("D", 5), "Quy": ("R", 6)}, certification="CERTIFIED", reporting_status="PARTIAL"
    )
    add_race(conn, "NV", "01", {"Ray": ("D", 5), "Sue": ("R", 6)}, is_test_data=True)
    add_race(conn, "NV", "02", {"Ray": ("D", 5), "Sue": ("R", 6)}, publication_status="STAGED")
    add_race(conn, "NV", "03", {"Ray": ("D", 5), "Sue": ("R", 6)}, reporting_status="UNAVAILABLE")
    add_source(conn, "test-mock", type="MOCK_FIXTURE", is_mock=True)
    add_race(conn, "AZ", "01", {"Tom": ("D", 5), "Una": ("R", 6)}, source="test-mock")
    add_source(conn, "test-off", is_enabled=False)
    add_race(conn, "AZ", "02", {"Tom": ("D", 5), "Una": ("R", 6)}, source="test-off")


def test_2026_follows_the_sites_rules(main, caplog):
    seed_2026(main)
    with caplog.at_level(logging.WARNING):
        found = database.results_2026(main, providers=["test-live", "test-mock", "test-off"])
    assert dict(found.schema) == SCHEMA
    rows = {(r["place"], r["stage"]): r for r in found.iter_rows(named=True)}
    assert set(rows) == {
        ("FL", "GENERAL"),
        ("GA", "GENERAL"),
        ("GA", "RUNOFF"),
        ("ME-02", "GENERAL"),
        ("PA-07", "GENERAL"),
        ("TX-01", "GENERAL"),
        ("WY-00", "GENERAL"),
    }
    pa = rows["PA-07", "GENERAL"]
    assert (pa["office"], pa["year"], pa["state"], pa["special"]) == ("HOUSE", 2026, "PA", False)
    assert (pa["votes_d"], pa["votes_r"], pa["votes_o"], pa["name_d"], pa["margin"]) == (600, 400, 50, "Ann", 20)
    assert rows["FL", "GENERAL"]["special"] and rows["FL", "GENERAL"]["margin"] == -50
    # 0 votes in a whole race is a count that hasn't come.
    assert rows["TX-01", "GENERAL"]["votes_r"] is None and rows["TX-01", "GENERAL"]["margin"] is None
    assert rows["WY-00", "GENERAL"]["votes_r"] == 90 and not rows["WY-00", "GENERAL"]["contested"]
    assert rows["GA", "GENERAL"]["votes_d"] == 48 and rows["GA", "GENERAL"]["votes_o"] == 3
    assert rows["GA", "RUNOFF"]["votes_d"] == 52 and rows["GA", "RUNOFF"]["votes_o"] is None
    assert rows["ME-02", "GENERAL"]["votes_d"] == 40
    assert "Left out 3 races" in caplog.text


# Polls. Made up too.


def add_poll(conn, name, answers=(("Approve", 40), ("Disapprove", 55.5)), **changes):
    poll = {"poll_type": "approval", "subject": "Test President", "end_date": "2026-12-01", "status": "PUBLISHED"}
    insert(
        conn,
        "polls",
        id=name,
        source="test",
        external_id=name,
        pollster="Test",
        population="LV",
        raw="{}",
        content_hash=name,
        sponsors=[],
        **poll | changes,
    )
    for order, (choice, pct, *rest) in enumerate(answers):
        party = rest[0] if rest else None
        insert(
            conn,
            "poll_answers",
            id=f"{name}-{order}",
            poll_id=name,
            choice=choice,
            pct=pct,
            party=party,
            sort_order=order,
        )


def test_only_published_polls_are_read(polls_db):
    add_poll(polls_db, "shown", sample_size=800, partisan="DEM")
    add_poll(polls_db, "waiting", status="NEEDS_REVIEW")
    add_poll(polls_db, "refused", status="REJECTED")
    add_poll(polls_db, "later", end_date="2026-12-20")
    add_poll(polls_db, "someone else", subject="Another President")
    [poll] = database.approval_polls(polls_db, "Test President", as_of=date(2026, 12, 10))
    assert (poll.id, poll.office, poll.place, poll.question) == ("shown", Office.PRESIDENT, "US", Question.APPROVAL)
    assert (poll.sample_size, poll.partisan, poll.start_date, poll.end_date) == (800, "DEM", None, date(2026, 12, 1))
    assert poll.answers == (PollAnswer("Approve", 40.0), PollAnswer("Disapprove", 55.5))


def test_every_kind_of_poll_has_its_office_and_place(polls_db):
    race = {"poll_type": "us-senate", "subject": "a race"}
    add_poll(polls_db, "senate", (("Ann", 51, "DEM"),), office="SENATE", race_code="PA-SEN", state="PA", **race)
    add_poll(polls_db, "house", office="HOUSE", race_code="PA-07", state="PA", district="07", **race)
    add_poll(polls_db, "unmatched", office="HOUSE", state="PA", **race)
    add_poll(polls_db, "ballot", poll_type="generic-ballot", subject="1900")
    add_poll(polls_db, "primary", poll_type="presidential-primary", subject="1900 Democratic", state="NH")
    found = {p.id: p for p in database.polls(polls_db)}
    assert "unmatched" not in found
    head_to_head, ballot, primary = Question.HEAD_TO_HEAD, Question.GENERIC_BALLOT, Question.PRIMARY
    assert (found["senate"].office, found["senate"].place) == (Office.SENATE, "PA")
    assert found["senate"].question is head_to_head and found["senate"].answers[0].party == "DEM"
    assert (found["house"].office, found["house"].place) == (Office.HOUSE, "PA-07")
    assert (found["ballot"].question, found["ballot"].office, found["ballot"].place) == (ballot, Office.HOUSE, "US")
    assert (found["primary"].question, found["primary"].office, found["primary"].place) == (
        primary,
        Office.PRESIDENT,
        "NH",
    )
    assert [p.id for p in database.generic_ballot_polls(polls_db, 1900)] == ["ballot"]
    assert {p.id for p in database.polls(polls_db, question=head_to_head)} >= {"senate", "house"}


def test_the_economy(main):
    assert database.indicator(main, "test.missing").is_empty()
    add_source(main, "test-economy")
    insert(
        main,
        "indicator_series",
        id="t",
        key="test.gdp",
        name="T",
        unit="%",
        frequency="QUARTERLY",
        source_id="test-economy",
    )
    for quarter, value in (("2026-07-01", 1.5), ("2026-04-01", -0.25)):
        insert(
            main,
            "indicator_observations",
            id=quarter,
            series_id="t",
            observed_at=quarter,
            value=value,
            fetched_at="2026-10-30",
        )
    found = database.indicator(main, "test.gdp")
    assert found.rows() == [
        (date(2026, 4, 1), -0.25, date(2026, 10, 30)),
        (date(2026, 7, 1), 1.5, date(2026, 10, 30)),
    ]


def test_the_presidential_field(main):
    for key, party in (("zed-test", "R"), ("amy-test", "D")):
        insert(
            main,
            "presidential_candidates",
            id=key,
            cycle=1900,
            key=key,
            name=key,
            party=party,
            status="DECLARED",
            home_state="PA",
            source_url="https://example.invalid",
            created_by="test",
            updated_by="test",
        )
    found = database.presidential_field(main, 1900)
    assert found["key"].to_list() == ["amy-test", "zed-test"] and found["party"].to_list() == ["D", "R"]
    assert isinstance(found, pl.DataFrame) and found["status_date"].to_list() == [None, None]
