import io
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import polars as pl
import psycopg
import pytest
from local_database import MAIN, POLLS, database_url
from test_contract import AS_OF, ELECTION_DAY, sample_parts

from whitehall.common import runs
from whitehall.common.artifacts import (
    BucketStore,
    LocalStore,
    decode_draws,
    encode_draws,
    load_simulations,
    store_from_env,
)
from whitehall.common.contract import ContractError
from whitehall.common.types import Environment, Office, SeatForecast
from whitehall.polls.types import Poll, PollAnswer, Question

ROLES = (Path(__file__).parents[1] / "sql" / "roles.sql").read_text()
FRAME = pl.DataFrame({"place": ["PA", "OH"], "margin": [1.5, None], "day": [AS_OF, None]})
POLL = Poll("p1", "Test", None, AS_OF, 800, "LV", False, None, Office.HOUSE, "US",
            (PollAnswer("DEM", 45.0, "DEM"), PollAnswer("REP", 44.0)), Question.GENERIC_BALLOT, "2028")  # fmt: skip


@dataclass(frozen=True)
class Settings:
    half_life: float
    years: tuple[int, ...]
    by_office: dict[Office, float | None]


SETTINGS = Settings(2.0, (2020, 2024), {Office.SENATE: 1.0, Office.HOUSE: None})
INPUTS = {"results": FRAME, "polls": [POLL], "environment": sample_parts()["environment"], "settings": SETTINGS}
DATES = {"polls": AS_OF, "gdp": None}


def forecast(store, **changes):
    settings = {"as_of": AS_OF, "election_day": ELECTION_DAY, "seed": 2**63 - 1, "n_sims": 3, "store": store}
    return runs.running("test-forecast", "v0", **settings | changes)


def draws(margins=((1.0, -2.5), (0.001, np.nan), (-0.001, 40.0))):
    return {"president.margins": ([("PA", False), ("ME-02", False)], np.array(margins), 0.01)}


# Files


def test_a_store_keeps_a_file_once_by_its_content(tmp_path):
    store = LocalStore(tmp_path)
    key = store.put("inputs", b"{}", "json")
    assert key == store.put("inputs", b"{}", "json") and key.startswith("local:models/inputs/44136fa3")
    assert store.get(key) == b"{}" and len(list(tmp_path.rglob("*.*"))) == 1
    for other in ("bucket:models/inputs/a.json", "local:../secret", "local:models/../../secret"):
        with pytest.raises(ValueError, match="not a file of this store"):
            store.get(other)
    next(tmp_path.rglob("*.json")).write_bytes(b"[]")
    with pytest.raises(ValueError, match="does not hold"):
        store.get(key)


class FakeS3:
    def __init__(self):
        self.objects = {}

    def put_object(self, *, Bucket, Key, Body, ContentType):
        self.objects[Bucket, Key] = Body

    def get_object(self, *, Bucket, Key):
        return {"Body": io.BytesIO(self.objects[Bucket, Key])}


def test_the_bucket_holds_the_same_names(tmp_path):
    client = FakeS3()
    key = BucketStore("b", client).put("inputs", b"{}", "json")
    assert key == LocalStore(tmp_path).put("inputs", b"{}", "json").replace("local:", "bucket:")
    assert BucketStore("b", client).get(key) == b"{}" and next(iter(client.objects))[1].startswith("models/inputs/")


def test_the_store_comes_from_the_settings(tmp_path):
    names = ("BUCKET", "ENDPOINT", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY")
    settings = {f"MODELS_ARTIFACT_{name}": "https://example.invalid" for name in names}
    assert isinstance(store_from_env(tmp_path, {}), LocalStore)
    store = store_from_env(tmp_path, settings | {"MODELS_ARTIFACT_BUCKET": "b"})
    assert isinstance(store, BucketStore) and store.describe == "bucket b/models"
    with pytest.raises(RuntimeError, match=r"Missing: MODELS_ARTIFACT_SECRET_ACCESS_KEY$"):
        store_from_env(tmp_path, settings | {"MODELS_ARTIFACT_SECRET_ACCESS_KEY": ""})


def test_draws_keep_who_won():
    margins = draws()["president.margins"][1]
    back = decode_draws(encode_draws(margins, 0.01), 2, 0.01)
    np.testing.assert_allclose(back, [[1.0, -2.5], [0.01, np.nan], [-0.01, 40.0]])
    with pytest.raises(ValueError, match="too large"):
        encode_draws(np.array([[400.0]]), 0.01)


# Inputs


def test_the_input_hash_ignores_order_and_nothing_else():
    same = runs.content_hash(FRAME)
    assert same == runs.content_hash(FRAME.reverse().select("day", "margin", "place"))
    assert same != runs.content_hash(FRAME.with_columns(pl.col("margin").fill_null(0)))
    assert same != runs.content_hash(FRAME.rename({"margin": "swing"}))
    assert runs.content_hash([1, 2]) == runs.content_hash([2, 1]) != runs.content_hash([1, 1, 2])
    assert runs.content_hash({"a": 1.0}) == runs.content_hash({"a": 1}) != runs.content_hash({"a": 1.5})
    assert runs.content_hash({"a": [1, 2]}) != runs.content_hash({"a": [2, 1]})


def test_a_past_run_can_be_rebuilt_from_its_files(tmp_path):
    with forecast(LocalStore(tmp_path)) as run:
        first = runs.save_inputs(run, INPUTS, DATES)
        runs.save_simulations(run, draws())
        document = runs.finish(run, **sample_parts())
    record = json.loads((tmp_path / "runs" / f"{run.id}.json").read_text())
    assert (record["status"], record["input_hash"]) == ("SUCCEEDED", first)
    assert record["input_dates"] == {"polls": "2028-09-01", "gdp": None}

    store = LocalStore(tmp_path)
    assert json.loads(store.get(record["artifacts"]["document"])) == document
    shapes = {"polls": list[Poll], "environment": Environment, "settings": Settings}
    inputs = runs.load_inputs(store, record["artifacts"]["inputs"], shapes)
    assert inputs["results"].equals(FRAME) and inputs["polls"] == [POLL]
    assert inputs["environment"] == INPUTS["environment"] and inputs["settings"] == SETTINGS
    with forecast(LocalStore(tmp_path)) as again:
        assert runs.save_inputs(again, inputs, DATES) == first
        runs.finish(again)
    columns, margins = load_simulations(store, record["artifacts"]["simulations"])["president.margins"]
    assert columns == [("PA", False), ("ME-02", False)] and margins.shape == (3, 2)


def test_a_run_that_breaks_is_marked_failed(tmp_path):
    with pytest.raises(ZeroDivisionError), forecast(LocalStore(tmp_path)) as run:
        1 / 0  # noqa: B018
    record = json.loads((tmp_path / "runs" / f"{run.id}.json").read_text())
    assert (record["status"], record["error_summary"]) == ("FAILED", "ZeroDivisionError: division by zero")
    with pytest.raises(RuntimeError, match="without a result"), forecast(LocalStore(tmp_path)):
        pass
    with pytest.raises(ValueError, match="needs saved inputs"), forecast(LocalStore(tmp_path)) as run:
        runs.finish(run)


def test_errors_are_scrubbed(monkeypatch):
    monkeypatch.setenv("MODELS_ARTIFACT_SECRET_ACCESS_KEY", "made-up-value")
    text = runs.scrub(
        RuntimeError(
            'no route to postgresql://someone@db.example.invalid/x, connection to server at "db.example.invalid" '
            "(10.0.0.1), port 5432 failed, token=abc, sent made-up-value\nDETAIL:  Failing row contains (1, 2)."
        )
    )
    for secret in ("someone", "example.invalid", "10.0.0.1", "abc", "made-up-value", "Failing row"):
        assert secret not in text


def test_the_commit_is_the_deployed_one(monkeypatch):
    assert len(runs.git_commit().removesuffix("-dirty")) == 40
    monkeypatch.setenv("RAILWAY_GIT_COMMIT_SHA", "abc")
    assert runs.git_commit() == "abc"


# The database


TABLES = ("model_lean", "model_environment", "model_poll_averages", "model_forecast", "model_forecast_totals",
          "model_nominee_effects", "model_backtests")  # fmt: skip


@pytest.fixture
def url():
    """The test database, without the runs these tests made, the published ones too."""
    address = database_url(MAIN)

    def clean():
        with psycopg.connect(address) as conn:
            # Turns off this connection's triggers, the one that keeps a published run included.
            conn.execute("SET LOCAL session_replication_role = replica")
            for table in TABLES:
                conn.execute(
                    f"DELETE FROM {table} WHERE run_id IN (SELECT id FROM model_runs WHERE model_key ^@ 'test-')"
                )
            conn.execute("DELETE FROM model_runs WHERE model_key ^@ 'test-'")

    clean()
    yield address
    clean()


def finished(url, tmp_path):
    with forecast(LocalStore(tmp_path), database_url=url) as run:
        runs.save_inputs(run, INPUTS, DATES)
        runs.finish(run, **sample_parts())
    return run


def publishable(url, **changes):
    """Today's run with every file in a bucket."""
    settings = {"as_of": datetime.now(UTC).date()} | changes
    with forecast(BucketStore("b", FakeS3()), database_url=url, **settings) as run:
        runs.save_inputs(run, INPUTS, DATES)
        runs.save_simulations(run, draws())
        runs.finish(run, **sample_parts())
    return run


def stored(url, run, table, columns, where="true"):
    """The columns of one of the run's rows."""
    key = "id" if table == "model_runs" else "run_id"
    with psycopg.connect(url) as conn:
        return conn.execute(f"SELECT {columns} FROM {table} WHERE {key} = %s AND {where}", [run.id]).fetchone()


@pytest.mark.db
def test_a_run_is_stored_whole(url, tmp_path):
    run = finished(url, tmp_path)
    assert [stored(url, run, table, "count(*)")[0] for table in TABLES] == [2, 3, 5, 3, 2, 2, 0]
    assert stored(url, run, "model_runs", "status::text, seed, n_sims, input_hash, published_at") == (
        "SUCCEEDED", 2**63 - 1, 3, run.input_hash, None,
    )  # fmt: skip
    assert stored(url, run, "model_runs", "input_dates, artifacts, completed_at >= started_at") == (
        {"polls": "2028-09-01", "gdp": None}, run.artifacts, True,
    )  # fmt: skip
    missing = stored(url, run, "model_forecast", "status::text, mean, win_probability_d, reason", "office = 'HOUSE'")
    assert missing == ("INSUFFICIENT_DATA", None, None, "New map")
    assert stored(url, run, "model_environment", "margin, weight", "key = 'gdp'") == (None, 0)
    assert stored(url, run, "model_environment", "margin, weight", "key = 'combined'") == (1.5, 1)
    tipping = "extras->'tippingPoints'->'PA'"
    assert stored(url, run, "model_forecast_totals", tipping, "office = 'PRESIDENT'") == (0.3,)


@pytest.mark.db
def test_a_failed_run_leaves_no_rows(url, tmp_path):
    lean = sample_parts()["leans"][0]
    with pytest.raises(psycopg.errors.UniqueViolation), forecast(LocalStore(tmp_path), database_url=url) as run:
        runs.save_inputs(run, INPUTS, DATES)
        runs.finish(run, leans=[lean, lean])
    status, error = stored(url, run, "model_runs", "status::text, error_summary")
    assert status == "FAILED" and error.startswith("UniqueViolation") and "PA" not in error
    assert stored(url, run, "model_lean", "count(*)") == (0,)


def test_a_result_with_the_wrong_shape_is_not_stored(tmp_path):
    half_known = SeatForecast(Office.HOUSE, "PA-07", False, None, None, None, 0.5, "insufficient_data", "x")
    with pytest.raises(ContractError), forecast(LocalStore(tmp_path)) as run:
        runs.save_inputs(run, INPUTS, DATES)
        runs.finish(run, forecasts=[half_known])
    assert run.status == "FAILED" and "document" not in run.artifacts


@pytest.mark.db
def test_a_published_run_is_frozen(url, tmp_path):
    run = publishable(url)
    assert runs.publish(url, run.id)
    with pytest.raises(ValueError, match="already published"):
        runs.publish(url, run.id)
    with pytest.raises(ValueError, match="no run"):
        runs.publish(url, "nobody")
    for change in (
        "UPDATE model_lean SET lean = 0 WHERE run_id = %s",
        "DELETE FROM model_forecast WHERE run_id = %s",
        "INSERT INTO model_lean (run_id, place, lean, sd, method) VALUES (%s, 'OH', 0, 1, 'late')",
        "UPDATE model_runs SET published_at = NULL WHERE id = %s",
        "UPDATE model_runs SET model_version = 'v1' WHERE id = %s",
        "DELETE FROM model_runs WHERE id = %s",
    ):
        with pytest.raises(psycopg.errors.RestrictViolation, match="is published"), psycopg.connect(url) as conn:
            conn.execute(change, [run.id])
    # Nor can another run's row be moved into it.
    other = finished(url, tmp_path)
    with pytest.raises(psycopg.errors.RestrictViolation), psycopg.connect(url) as conn:
        conn.execute("UPDATE model_lean SET run_id = %s, place = 'OH' WHERE run_id = %s", [run.id, other.id])
    for table in (*TABLES, "model_runs"):
        with pytest.raises(psycopg.errors.RestrictViolation, match="be emptied"), psycopg.connect(url) as conn:
            conn.execute(f"TRUNCATE {table} CASCADE")
    with pytest.raises(psycopg.errors.RestrictViolation, match="start out"), psycopg.connect(url) as conn:
        conn.execute(
            """INSERT INTO model_runs (id, model_key, model_version, status, as_of, seed, git_commit, completed_at,
                 published_at) VALUES ('born', 'test-born', 'v0', 'SUCCEEDED', now(), 1, 'x', now(), now())"""
        )


@pytest.mark.db
def test_only_todays_forecast_with_lasting_files_is_published(url, tmp_path):
    today = datetime.now(UTC).date()
    with pytest.raises(ValueError, match="aren't in the bucket"):
        with forecast(LocalStore(tmp_path), database_url=url, as_of=today) as local:
            runs.save_inputs(local, INPUTS, DATES)
            runs.save_simulations(local, draws())
            runs.finish(local, **sample_parts())
        runs.publish(url, local.id)
    with pytest.raises(ValueError, match="but was made on"):
        runs.publish(url, publishable(url, as_of=today - timedelta(1)).id)
    with forecast(BucketStore("b", FakeS3()), database_url=url, as_of=today, election_day=None) as scored:
        runs.save_inputs(scored, INPUTS, DATES)
        runs.finish_backtest(scored, [])
    with pytest.raises(ValueError, match="is not a forecast"):
        runs.publish(url, scored.id)

    # Yesterday's own run, published after today's, would put an older forecast on top.
    late, newer = publishable(url), publishable(url)
    with psycopg.connect(url) as conn:
        conn.execute(
            "UPDATE model_runs SET as_of = as_of - 1, started_at = started_at - interval '1 day' WHERE id = %s",
            [late.id],
        )
    runs.publish(url, newer.id)
    with pytest.raises(ValueError, match="is older than the published one"):
        runs.publish(url, late.id)


@pytest.mark.db
def test_a_run_that_was_killed_is_marked_failed_by_the_next_one(url, tmp_path):
    def start():
        return runs.start("test-killed", "v0", as_of=AS_OF, seed=1, store=LocalStore(tmp_path), database_url=url)

    dead, busy = start(), start()
    with psycopg.connect(url) as conn:
        conn.execute("UPDATE model_runs SET started_at = now() - interval '7 hours' WHERE id = %s", [dead.id])
    start()
    assert stored(url, dead, "model_runs", "status::text, error_summary") == ("FAILED", "Never finished")
    assert stored(url, busy, "model_runs", "status::text") == ("RUNNING",)
    assert stored(url, busy, "model_runs", "started_at") == (busy.started_at,)


def test_an_address_python_can_not_read_is_still_removed(monkeypatch):
    address = "postgresql://someone:a[b@db.example.invalid/x"
    monkeypatch.setenv("MODELS_POLLS_DATABASE_URL", address)
    assert "example" not in runs.scrub(ValueError(f"could not reach {address}"))


@pytest.mark.db
def test_only_a_finished_run_is_published_and_nothing_changes_with_it(url, tmp_path):
    with pytest.raises(ZeroDivisionError), forecast(LocalStore(tmp_path), database_url=url) as run:
        1 / 0  # noqa: B018
    with pytest.raises(ValueError, match="is FAILED"):
        runs.publish(url, run.id)
    with pytest.raises(psycopg.errors.CheckViolation), psycopg.connect(url) as conn:
        conn.execute("UPDATE model_runs SET published_at = now() WHERE id = %s", [run.id])
    run = finished(url, tmp_path)
    with pytest.raises(psycopg.errors.RestrictViolation, match="nothing else"), psycopg.connect(url) as conn:
        conn.execute("UPDATE model_runs SET published_at = now(), seed = 1 WHERE id = %s", [run.id])


LEAN = "model_lean (run_id, place, lean, sd, method)"
SEAT = "model_forecast (run_id, office, place, status, mean, low, high, win_probability_d, reason)"
PART = "model_environment (run_id, key, label, weight, source)"
AVERAGE = "model_poll_averages (run_id, office, place, as_of, status, margin, polls, pollsters, method)"
TOTAL = "model_forecast_totals (run_id, office, win_probability_d, win_probability_r, tie_probability, distribution)"


@pytest.mark.db
@pytest.mark.parametrize(
    ("into", "values"),
    [
        (LEAN, "'X', 101, 1, 'x'"),
        (LEAN, "'X', 'NaN', 1, 'x'"),
        (SEAT, "'HOUSE', 'X', 'INSUFFICIENT_DATA', NULL, NULL, NULL, 0.5, 'x'"),
        (SEAT, "'HOUSE', 'X', 'INSUFFICIENT_DATA', NULL, NULL, NULL, NULL, NULL"),
        (SEAT, "'HOUSE', 'X', 'FORECAST', 0, -1, 1, NULL, NULL"),
        (SEAT, "'HOUSE', 'X', 'FORECAST', 0, -1, 1, 1.1, NULL"),
        (SEAT, "'HOUSE', 'X', 'FORECAST', 0, 1, -1, 0.5, NULL"),
        (PART, "'x', 'x', 0.5, 'x'"),
        (AVERAGE, "'SENATE', 'PA', '2028-01-01', 'NONE', 0, 0, 0, 'x'"),
        (TOTAL, "'HOUSE', 0.6, 0.6, 0, '[]'"),
    ],
)
def test_the_database_refuses_impossible_numbers(url, tmp_path, into, values):
    run = finished(url, tmp_path)
    with pytest.raises(psycopg.errors.CheckViolation), psycopg.connect(url) as conn:
        conn.execute(f"INSERT INTO {into} VALUES (%s, {values})", [run.id])


@pytest.mark.db
def test_backtest_scores(url, tmp_path):
    score = runs.BacktestScore(Office.PRESIDENT, 2024, "held_out", "mean_error", 2.5, 51, "uniform_swing", 2.75)
    alone = runs.BacktestScore(Office.PRESIDENT, 2024, "held_out", "range_coverage", 0.8, 51)
    settings = {"as_of": AS_OF, "seed": 1, "store": LocalStore(tmp_path), "database_url": url}
    with runs.running("test-backtest", "v0", **settings) as run:
        runs.finish_backtest(run, [score, alone])
    columns = "model_version, split::text, value, rival, rival_value, n"
    found = [stored(url, run, "model_backtests", columns, f"metric = '{s.metric}'") for s in (score, alone)]
    assert found == [("v0", "HELD_OUT", 2.5, "uniform_swing", 2.75, 51), ("v0", "HELD_OUT", 0.8, None, None, 51)]
    with pytest.raises(psycopg.errors.UniqueViolation), runs.running("test-backtest", "v0", **settings) as run:
        runs.finish_backtest(run, [alone, alone])


# The roles


def attempt(conn, role, statement):
    """What Postgres says to `role`: None when it allows the statement."""
    try:
        with conn.transaction(force_rollback=True):
            conn.execute(f"SET LOCAL ROLE {role}")
            conn.execute(statement)
    except psycopg.Error as error:
        return type(error)
    return None


@pytest.mark.db
def test_the_roles_reach_only_what_they_should(url, tmp_path):
    run = finished(url, tmp_path)
    denied = psycopg.errors.InsufficientPrivilege
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(ROLES)
        conn.execute(ROLES)  # safe to run again
        for table in ("historical_results", "contests", "candidate_votes", "presidential_candidates", "model_runs"):
            assert attempt(conn, "models_reader", f"SELECT * FROM {table} LIMIT 1") is None
        for table in ("admin_users", "admin_sessions", "users", "researcher_users", "receipts"):
            for role in ("models_reader", "models_writer"):
                assert attempt(conn, role, f"SELECT * FROM {table} LIMIT 1") is denied
        for statement in (
            "DELETE FROM historical_results",
            "UPDATE contests SET name = 'x'",
            "SELECT * FROM historical_results",
            "DELETE FROM model_lean",
            "TRUNCATE model_lean",
            "UPDATE model_lean SET lean = 0",
            "UPDATE model_runs SET seed = 1",
            "ALTER TABLE model_runs DISABLE TRIGGER USER",
            "SET LOCAL session_replication_role = replica",
            "CREATE TABLE public.model_extra (id INT)",
        ):
            assert attempt(conn, "models_writer", statement) is denied, statement
        assert attempt(conn, "models_reader", f"INSERT INTO {LEAN} VALUES ('x', 'X', 0, 1, 'x')") is denied
        publish = f"UPDATE model_runs SET published_at = now() WHERE id = '{run.id}'"
        assert attempt(conn, "models_writer", publish) is None and attempt(conn, "models_reader", publish) is denied


@pytest.mark.db
def test_the_writer_role_can_do_a_whole_run(url, tmp_path):
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(ROLES)
    # `options` makes the connection act as the role, which has no way to sign in here.
    run = finished(f"{url}?options=-c%20role%3Dmodels_writer", tmp_path)
    assert stored(url, run, "model_runs", "status::text") == ("SUCCEEDED",)


@pytest.mark.db
def test_the_reader_reads_polls():
    with psycopg.connect(database_url(POLLS), autocommit=True) as conn:
        conn.execute(ROLES)
        assert attempt(conn, "models_reader", "SELECT * FROM polls, poll_answers LIMIT 1") is None
        assert attempt(conn, "models_reader", "SELECT * FROM poll_sync_runs") is psycopg.errors.InsufficientPrivilege
        assert attempt(conn, "models_writer", "SELECT * FROM polls") is psycopg.errors.InsufficientPrivilege
