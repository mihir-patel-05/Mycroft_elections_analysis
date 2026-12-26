"""The bookkeeping every run shares: what it read, which code and seed it used, what it wrote, and whether it worked.

    with running("forecast-2028", "v1", as_of=..., election_day=..., seed=7, n_sims=4000,
                 store=store_from_env(), database_url=os.environ.get(WRITER_URL)) as run:
        save_inputs(run, {"results": results, "polls": polls, "settings": settings}, {"polls": newest_poll_day})
        ...
        finish(run, leans=..., forecasts=..., totals=...)
    publish(url, run.id)      # only when someone asked for it

With no `database_url` nothing goes to Postgres: the store gets the same files, and a LocalStore also gets
runs/<id>.json, which says what the run's row would have said.
"""

import hashlib
import json
import logging
import os
import re
import subprocess
import types
import typing
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field, fields, is_dataclass
from datetime import UTC, date, datetime
from enum import Enum
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

import polars as pl
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from whitehall.common import artifacts
from whitehall.common.artifacts import ArtifactStore, Draws, LocalStore
from whitehall.common.contract import RunInfo, _camel, dumps, to_document, to_json
from whitehall.common.types import Office

log = logging.getLogger(__name__)

WRITER_URL = "MODELS_WRITER_DATABASE_URL"
"""The main database with the `models_writer` role. Unset, a run is kept in files only."""

REPO = Path(__file__).resolve().parents[3]


@dataclass
class Run:
    id: str
    model_key: str
    model_version: str
    as_of: date
    election_day: date | None
    seed: int
    n_sims: int | None
    git_commit: str
    started_at: datetime
    store: ArtifactStore
    database_url: str | None = field(repr=False)
    status: str = "RUNNING"
    input_hash: str | None = None
    input_dates: dict[str, date | None] = field(default_factory=dict)
    artifacts: dict[str, str] = field(default_factory=dict)


NOT_IN_THE_ROW = {"store", "database_url"}
WRITTEN_AT_THE_END = {"status", "input_hash", "input_dates", "artifacts"}


@dataclass(frozen=True)
class BacktestScore:
    office: Office
    year: int
    split: str
    """"tuned_on" or "held_out"."""
    metric: str
    value: float
    n: int
    rival: str | None = None
    """"same_as_last_time", "uniform_swing": a row for each."""
    rival_value: float | None = None
    model_version: str | None = None
    """The version scored, when it isn't the run's own."""


def git_commit() -> str:
    """The commit this code is from. Railway names it; elsewhere git does, with "-dirty" for changes in models/."""
    if deployed := os.environ.get("RAILWAY_GIT_COMMIT_SHA"):
        return deployed

    def git(*args: str) -> str:
        return subprocess.run(["git", "-C", REPO, *args], capture_output=True, text=True, check=True).stdout.strip()

    try:
        return git("rev-parse", "HEAD") + ("-dirty" if git("status", "--porcelain", "--", "models") else "")
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def start(
    model_key: str,
    model_version: str,
    *,
    as_of: date,
    seed: int,
    store: ArtifactStore,
    election_day: date | None = None,
    n_sims: int | None = None,
    database_url: str | None = None,
) -> Run:
    if not 0 <= seed < 2**63:
        raise ValueError("A seed is a whole number from 0 to 2**63 - 1, the largest the database holds")
    run = Run(
        id=str(uuid4()),
        model_key=model_key,
        model_version=model_version,
        as_of=as_of,
        election_day=election_day,
        seed=seed,
        n_sims=n_sims,
        git_commit=git_commit(),
        # To the millisecond, as the document and the database hold it.
        started_at=(now := datetime.now(UTC)).replace(microsecond=now.microsecond // 1000 * 1000),
        store=store,
        database_url=database_url,
    )
    if database_url:
        known = {f.name: getattr(run, f.name) for f in fields(run) if f.name not in NOT_IN_THE_ROW}
        with psycopg.connect(database_url) as conn:
            # A run that was killed outright couldn't say so.
            conn.execute(
                """UPDATE model_runs SET status = 'FAILED', completed_at = now(), error_summary = 'Never finished'
                   WHERE model_key = %s AND status = 'RUNNING' AND started_at < now() - interval '6 hours'""",
                [model_key],
            )
            _insert(conn, "model_runs", [{k: v for k, v in known.items() if k not in WRITTEN_AT_THE_END}])
    log.info("Run %s of %s %s started. Files go to %s", run.id, model_key, model_version, store.describe)
    return run


@contextmanager
def running(model_key: str, model_version: str, **settings: Any) -> Iterator[Run]:
    """`start`, and the run is marked failed when anything goes wrong before `finish`."""
    run = start(model_key, model_version, **settings)
    try:
        yield run
        if run.status == "RUNNING":
            raise RuntimeError("The run ended without a result")
    except BaseException as error:
        if run.status == "RUNNING":
            try:
                fail(run, error)
            except Exception as second:
                log.error("Run %s failed and could not be marked: %s", run.id, scrub(second))
        raise


# Inputs


def _hash_rows(rows: list[str]) -> str:
    return hashlib.sha256("\n".join(sorted(rows)).encode()).hexdigest()


def _plain_numbers(value: Any) -> Any:
    """1.0 and 1 are the same number, and are written the same here."""
    if isinstance(value, dict):
        return {key: _plain_numbers(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_plain_numbers(item) for item in value]
    return int(value) if isinstance(value, float) and value.is_integer() else value


def content_hash(value: Any) -> str:
    """The same for the same data, whatever order its rows, columns or keys came in. Order inside a row counts."""
    if isinstance(value, pl.DataFrame):
        columns = sorted(value.columns)
        rows = (dumps(_plain_numbers(to_json(row))) for row in value.select(columns).iter_rows())
        return _hash_rows([dumps(columns), *rows])
    plain = _plain_numbers(to_json(value))
    return _hash_rows([dumps(row) for row in plain] if isinstance(plain, list) else [dumps(plain)])


def save_inputs(run: Run, inputs: Mapping[str, Any], dates: Mapping[str, date | None]) -> str:
    """Saves everything the run reads, and returns the hash of it all.

    A frame is saved as Parquet and anything else (dataclasses, lists of them, plain values) as JSON. The model's
    settings are an input too. `dates` says how new each input is, None when it was missing.
    """
    files = {}
    for name, value in inputs.items():
        if isinstance(value, pl.DataFrame):
            buffer = BytesIO()
            value.write_parquet(buffer)
            data, suffix = buffer.getvalue(), "parquet"
        else:
            data, suffix = dumps(to_json(value)).encode(), "json"
        files[name] = {"key": run.store.put("inputs", data, suffix), "hash": content_hash(value)}
    run.input_hash = _hash_rows([f"{name} {file['hash']}" for name, file in files.items()])
    run.input_dates = dict(dates)
    index = {"hash": run.input_hash, "dates": to_json(run.input_dates), "files": files}
    run.artifacts["inputs"] = run.store.put("inputs", dumps(index).encode(), "json")
    return run.input_hash


def load_inputs(store: ArtifactStore, key: str, shapes: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """A past run's inputs, to run it again. `key` is the run's artifacts["inputs"].

    Frames come back as they were. `shapes` says what the others are: {"polls": list[Poll]}. One that isn't named
    comes back as plain JSON values.
    """
    index = json.loads(store.get(key))
    inputs: dict[str, Any] = {}
    for name, file in index["files"].items():
        data = store.get(file["key"])
        if file["key"].endswith(".parquet"):
            inputs[name] = pl.read_parquet(BytesIO(data))
        else:
            inputs[name] = from_json((shapes or {}).get(name, Any), json.loads(data))
        if content_hash(inputs[name]) != file["hash"]:
            raise ValueError(f"The saved input {name!r} did not come back the same")
    return inputs


def from_json(shape: Any, value: Any) -> Any:
    """Undoes contract.to_json for a value of type `shape`."""
    origin, args = typing.get_origin(shape), typing.get_args(shape)
    if shape is Any or value is None:
        return value
    if origin in (typing.Union, types.UnionType):
        options = [option for option in args if option is not type(None)]
        return value if type(value) in options else from_json(options[0], value)
    if is_dataclass(shape):
        hints = typing.get_type_hints(shape)
        return shape(**{f.name: from_json(hints[f.name], value[_camel(f.name)]) for f in fields(shape)})
    if hasattr(shape, "_fields"):
        hints = typing.get_type_hints(shape)
        return shape(*(from_json(hints[name], item) for name, item in zip(shape._fields, value, strict=True)))
    if origin is tuple and args[-1] is not Ellipsis:
        return tuple(from_json(arg, item) for arg, item in zip(args, value, strict=True))
    if origin in (tuple, list) or (isinstance(origin, type) and issubclass(origin, Sequence)):
        return (tuple if origin is tuple else list)(from_json(args[0], item) for item in value)
    if isinstance(origin, type) and issubclass(origin, Mapping):
        return {from_json(args[0], k): from_json(args[1], v) for k, v in value.items()}
    if shape is date:
        return date.fromisoformat(value)
    if shape is datetime:
        return datetime.fromisoformat(value)
    if isinstance(shape, type) and (issubclass(shape, Enum) or shape in (int, float)):
        return shape(value)
    return value


def save_simulations(run: Run, draws: Mapping[str, Draws]) -> str:
    """See artifacts.save_simulations. The run's document and row point to the manifest."""
    run.artifacts["simulations"] = artifacts.save_simulations(run.store, run.id, run.seed, draws)
    return run.artifacts["simulations"]


# Results


def finish(run: Run, **parts: Any) -> dict:
    """Checks the results, saves the document, and writes every row and the success in one transaction.

    `parts` are those of contract.to_document. Returns the document. The run is not published.
    """
    if run.input_hash is None or run.election_day is None or run.n_sims is None:
        raise ValueError("A forecast needs saved inputs, an election day and a number of simulations")
    info = RunInfo(**{f.name: getattr(run, f.name) for f in fields(RunInfo)})
    document = to_document(info, **parts)
    run.artifacts["document"] = run.store.put("documents", dumps(document).encode(), "json")
    _complete(run, _rows(document))
    return document


def finish_backtest(run: Run, scores: Sequence[BacktestScore]) -> None:
    """Saves and stores the scores, in one transaction with the run's success."""
    run.artifacts["scores"] = run.store.put("backtests", dumps(to_json(list(scores))).encode(), "json")
    rows = [
        {f.name: getattr(score, f.name) for f in fields(score)}
        | {"split": score.split.upper(), "model_version": score.model_version or run.model_version}
        for score in scores
    ]
    _complete(run, {"model_backtests": rows})


def fail(run: Run, error: BaseException | str) -> str:
    """Marks the run failed. Returns the reason as stored, without addresses or secrets."""
    summary = scrub(error)
    if run.database_url:
        with psycopg.connect(run.database_url) as conn:
            _close(conn, run, "FAILED", summary)
    run.status = "FAILED"
    _keep_record(run, summary)
    return summary


def publish(database_url: str, run_id: str) -> datetime:
    """Shows the run on the site. It can't be undone or changed afterwards: a correction is a new run.

    Only a forecast of the day it was made, with its files in the bucket, and never behind a newer one: a backtest or a
    run for a past day isn't what the site shows, and files on one machine don't last.
    """
    with psycopg.connect(database_url) as conn:
        run = (
            conn.cursor(row_factory=dict_row)
            .execute(
                """SELECT status::text, published_at, election_day, model_key, as_of,
                          (started_at AT TIME ZONE 'UTC')::date AS made_on, artifacts,
                          (SELECT max(o.as_of) FROM model_runs o
                           WHERE o.model_key = r.model_key AND o.published_at IS NOT NULL) AS newest
                   FROM model_runs r WHERE id = %s""",
                [run_id],
            )
            .fetchone()
        )
        if not run:
            raise ValueError(f"There is no run {run_id}")
        kept = [run["artifacts"].get(name, "") for name in ("inputs", "simulations", "document")]
        for problem, why in (
            (run["published_at"], "is already published"),
            (run["status"] != "SUCCEEDED", f"is {run['status']}, not SUCCEEDED"),
            (run["election_day"] is None, "is not a forecast"),
            (run["as_of"] != run["made_on"], f"is for {run['as_of']} but was made on {run['made_on']}"),
            (run["newest"] and run["as_of"] < run["newest"], f"is older than the published one of {run['newest']}"),
            (not all(key.startswith("bucket:") for key in kept), "has files that aren't in the bucket"),
        ):
            if problem:
                raise ValueError(f"Run {run_id} {why}")
        row = conn.execute(
            "UPDATE model_runs SET published_at = now() WHERE id = %s AND published_at IS NULL RETURNING published_at",
            [run_id],
        ).fetchone()
        if not row:
            raise ValueError(f"Run {run_id} is already published")
        return row[0]


def _complete(run: Run, tables: Mapping[str, list[dict]]) -> None:
    if run.status != "RUNNING":
        raise ValueError(f"Run {run.id} is already {run.status}")
    if run.database_url:
        with psycopg.connect(run.database_url) as conn:
            for table, rows in tables.items():
                _insert(conn, table, [{"run_id": run.id, **row} for row in rows])
            _close(conn, run, "SUCCEEDED")
    run.status = "SUCCEEDED"
    _keep_record(run)


def _close(conn: psycopg.Connection, run: Run, status: str, error: str | None = None) -> None:
    done = conn.execute(
        """UPDATE model_runs SET status = %s, completed_at = now(), input_hash = %s, input_dates = %s, artifacts = %s,
             error_summary = %s WHERE id = %s AND status = 'RUNNING'""",
        [status, run.input_hash, Jsonb(to_json(run.input_dates)), Jsonb(run.artifacts), error, run.id],
    )
    if done.rowcount != 1:
        raise RuntimeError(f"Run {run.id} is not running in the database")


def _keep_record(run: Run, error: str | None = None) -> None:
    """The run's row as a file, when there is no database to hold it."""
    if run.database_url or not isinstance(run.store, LocalStore):
        return
    record = {f.name: getattr(run, f.name) for f in fields(run) if f.name not in NOT_IN_THE_ROW}
    path = run.store.folder / "runs" / f"{run.id}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(dumps(to_json(record | {"error_summary": error}), indent=2) + "\n")


def _insert(conn: psycopg.Connection, table: str, rows: Sequence[Mapping[str, Any]]) -> None:
    if not rows:
        return
    names = list(rows[0])
    query = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
        sql.Identifier(table),
        sql.SQL(", ").join(map(sql.Identifier, names)),
        sql.SQL(", ").join(sql.Placeholder() * len(names)),
    )
    with conn.cursor() as cursor:
        cursor.executemany(query, [[row[name] for name in names] for row in rows])


def _snake(name: str) -> str:
    return re.sub(r"[A-Z]", lambda m: f"_{m[0].lower()}", name)


def _row(item: Mapping[str, Any], **changes: Any) -> dict:
    return {_snake(key): value for key, value in item.items()} | changes


def _rows(document: dict) -> dict[str, list[dict]]:
    """The checked document as table rows, so the database holds exactly what the document says."""
    environment = document["environment"]
    parts = []
    if environment:
        combined = {
            "key": "combined",
            "label": "Combined estimate",
            "weight": 1,
            "source": environment["method"],
            "detail": {"electionDay": environment["electionDay"]},
            **{key: environment[key] for key in ("margin", "sd", "asOf")},
        }
        parts = [_row(part, detail=Jsonb(part["detail"])) for part in (*environment["parts"], combined)]
    averages = []
    for average in document["pollAverages"]:
        row = _row(average, status=average["status"].upper())
        named = row.pop("matchup") or {}
        averages.append(row | {"matchup_d": named.get("d"), "matchup_r": named.get("r")})
    return {
        "model_lean": [_row(lean) for lean in document["leans"]],
        "model_environment": parts,
        "model_poll_averages": averages,
        "model_forecast": [_row(seat, status=seat["status"].upper()) for seat in document["forecasts"]],
        "model_forecast_totals": [
            _row(total, distribution=Jsonb(total["distribution"]), extras=Jsonb(total["extras"]))
            for total in document["totals"]
        ],
        "model_nominee_effects": [
            _row(effect, evidence=effect["evidence"].upper()) for effect in document["nomineeEffects"]
        ],
    }


def scrub(error: BaseException | str) -> str:
    """An error in one line that is safe to store and log: no addresses, no secrets, no row values."""
    text = f"{type(error).__name__}: {error}" if isinstance(error, BaseException) else error
    for name, value in os.environ.items():
        if name.startswith("MODELS_") and value and re.search(r"URL|KEY|SECRET|ENDPOINT", name):
            try:
                url = urlsplit(value) if "://" in value else None
            except ValueError:  # libpq takes addresses that Python can't read
                url = None
            for secret in (value, *((url.netloc, url.password, url.hostname) if url else ())):
                text = text.replace(secret, "[removed]") if secret else text
    text = re.sub(r"\b[a-z][a-z0-9+.-]*://\S+", "[address]", text, flags=re.IGNORECASE)
    text = re.sub(r'(server at |host(?: name)? )"[^"]*"(?: \([^)]*\))?', r"\1[address]", text)
    text = re.sub(r"\b(password|secret|token|key)(\s*[=:]\s*)\S+", r"\1\2[removed]", text, flags=re.IGNORECASE)
    # Postgres quotes the whole row that broke a rule.
    text = re.sub(r"\b(DETAIL|CONTEXT):.*", "", text, flags=re.DOTALL)
    return re.sub(r"\s+", " ", text).strip()[:500]
