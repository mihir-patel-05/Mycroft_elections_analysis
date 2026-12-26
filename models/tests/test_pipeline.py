"""The whole run, from inputs to a saved document. Polls, candidates and 2026 results here are made up."""

import json
import os
import re
import signal
from dataclasses import replace
from datetime import date, timedelta

import polars as pl
import psycopg
import pytest
from local_database import MAIN, POLLS, database_url

from whitehall import cli, pipeline
from whitehall.common import artifacts, runs
from whitehall.common.places import UNITS
from whitehall.common.types import Office, PollStatus
from whitehall.polls.types import Poll, PollAnswer, Question

AS_OF = date(2026, 12, 26)
SIMS = 400


def poll(n: int, answers, question=Question.HEAD_TO_HEAD, office=Office.PRESIDENT, place="US", subject=None) -> Poll:
    end = AS_OF - timedelta(3 + n)
    return Poll(
        f"p{n}{place}{question}", f"Pollster {n}", end, end, 1000, "RV", False, None, office, place,
        tuple(PollAnswer(*a) for a in answers), question, subject,
    )  # fmt: skip


def candidate(key: str, party: str, status: str = "DECLARED") -> dict:
    return dict.fromkeys(pipeline.FIELD_SCHEMA) | {"key": key, "name": key.title(), "party": party, "status": status}


def field(*candidates: dict) -> pl.DataFrame:
    return pl.DataFrame(list(candidates), schema=pipeline.FIELD_SCHEMA)


@pytest.fixture(scope="module")
def files() -> pipeline.Inputs:
    return pipeline.gather_files()


@pytest.fixture(scope="module")
def full(files) -> pipeline.Inputs:
    """What the database would give: every kind of input."""
    house = files.results.filter(pl.col("office") == "HOUSE", pl.col("year") == 2024)
    quarters = pl.date_range(date(2025, 1, 1), date(2026, 7, 1), "3mo", eager=True)
    return pipeline.Inputs(
        results=pl.concat([files.results, house.with_columns(pl.lit(2026, pl.Int32).alias("year"))]),
        approval=[poll(n, [("Approve", 38.0), ("Disapprove", 58.0)], Question.APPROVAL) for n in range(4)],
        generic_ballot=[
            poll(n, [("Dem", 46.0, "DEM"), ("Rep", 43.0, "REP")], Question.GENERIC_BALLOT, Office.HOUSE, "US", "2028")
            for n in range(3)
        ],
        gdp_growth=pl.DataFrame(
            {"period": quarters, "value": [2.0] * len(quarters), "fetched_on": [date(2026, 12, 23)] * len(quarters)},
            schema=pipeline.GDP_SCHEMA,
        ),
        candidates=field(candidate("ann", "D"), candidate("bob", "R"), candidate("cal", "R", "DECLINED")),
    )


def compute(inputs: pipeline.Inputs, seed: int = 1) -> pipeline.Forecast:
    return pipeline.compute(inputs, AS_OF, seed=seed, n_sims=SIMS)


@pytest.fixture(scope="module")
def forecast(full) -> pipeline.Forecast:
    return compute(full)


def total(forecast: pipeline.Forecast, office: Office):
    return next((t for t in forecast.totals if t.office == office), None)


def test_every_seat_of_all_three_offices_is_there(forecast):
    counts = {o: sum(s.office == o for s in forecast.forecasts) for o in Office}
    assert counts == {Office.PRESIDENT: 56, Office.SENATE: 35, Office.HOUSE: 435}
    assert [t.office for t in forecast.totals] == [Office.PRESIDENT, Office.SENATE, Office.HOUSE]
    assert total(forecast, Office.HOUSE).extras["experimental"]
    assert forecast.draws["president.margins"][1].shape == (SIMS, 56)
    assert forecast.draws["house.margins"][1].shape == (SIMS, 435)


def test_without_2026_results_the_house_is_unknown_and_has_no_total(files):
    forecast = compute(files)
    house = [s for s in forecast.forecasts if s.office == Office.HOUSE]
    assert len(house) == 435
    assert {(s.status, s.mean, s.win_probability_d) for s in house} == {("insufficient_data", None, None)}
    assert total(forecast, Office.HOUSE) is None
    assert forecast.house_coverage.forecast == 0


def test_the_environment_reads_the_sites_average_and_gdp(full):
    inputs = pipeline.environment_inputs(full, AS_OF)
    assert (inputs.approval.value, inputs.approval.day) == (-20.0, AS_OF - timedelta(3))
    assert inputs.generic_ballot.value == pytest.approx(100 * 3 / 89)
    assert inputs.growth.value == pytest.approx(2.0)
    assert (inputs.growth.day, inputs.growth.period) == (date(2026, 12, 23), "2026Q3")
    assert (inputs.president_party, inputs.terms, inputs.president_on_ballot) == ("R", 1, False)


def test_one_pollster_is_not_an_average(full):
    inputs = pipeline.environment_inputs(
        replace(full, approval=full.approval[:1], gdp_growth=full.gdp_growth[:0]), AS_OF
    )
    assert inputs.approval is None
    assert inputs.growth is None


def test_a_missing_quarter_is_not_a_quarter_without_growth(full):
    fast = full.gdp_growth.with_columns(value=pl.lit(4.0))
    gap = fast.filter(pl.col("period") != date(2026, 4, 1))
    assert pipeline.environment_inputs(replace(full, gdp_growth=fast), AS_OF).growth.value == pytest.approx(4.0)
    assert pipeline.environment_inputs(replace(full, gdp_growth=gap), AS_OF).growth is None


def test_nothing_missing_is_filled_in_from_the_committed_history(full):
    empty = replace(full, approval=[], generic_ballot=[], gdp_growth=full.gdp_growth[:0], candidates=field())
    assert set(pipeline.newest(empty, AS_OF).items()) == {
        ("results", date(2026, 11, 3)), *((name, None) for name in ("approval", "generic_ballot", "gdp")),
        ("race_polls", None), ("candidates", None),
    }  # fmt: skip


def test_polls_naming_possible_nominees_leave_the_headline_alone(full, forecast):
    named = [poll(n, [("Ann", 60.0, "DEM", "name:ann"), ("Bob", 35.0, "REP", "name:bob")]) for n in range(5)]
    with_polls = compute(replace(full, race_polls=named))
    assert total(with_polls, Office.PRESIDENT) == total(forecast, Office.PRESIDENT)
    assert {a.status for a in with_polls.poll_averages} == {PollStatus.NONE}
    assert {e.candidate_key for e in with_polls.nominee_effects} == {"ann", "bob"}, "Cal declined"

    chosen = field(candidate("ann", "D", "NOMINEE"), candidate("bob", "R", "NOMINEE"))
    after = compute(replace(full, race_polls=named, candidates=chosen))
    national = after.poll_averages[0]
    assert (national.place, national.status, national.matchup) == ("US", "average", ("ann", "bob"))
    assert total(after, Office.PRESIDENT).win_probability_d > total(forecast, Office.PRESIDENT).win_probability_d


def test_a_home_state_counts_once_both_nominees_are_known(full):
    pennsylvania, ohio = {"home_state": "PA"}, {"home_state": "OH"}
    chosen = field(candidate("ann", "D", "NOMINEE") | pennsylvania, candidate("bob", "R", "NOMINEE") | ohio)
    generic = pipeline.estimates(replace(full, candidates=field()), AS_OF).leans
    named = pipeline.estimates(replace(full, candidates=chosen), AS_OF).leans
    assert named["PA"].lean > generic["PA"].lean and named["PA"].sd > generic["PA"].sd
    assert named["OH"].lean < generic["OH"].lean
    assert {u for u in UNITS if named[u] != generic[u]} == {"PA", "OH"}
    half = full.candidates.with_columns(home_state=pl.lit("PA"))
    assert pipeline.estimates(replace(full, candidates=half), AS_OF).leans == generic, "nobody is nominated yet"


def test_every_unit_has_an_average_row(forecast):
    assert [a.place for a in forecast.poll_averages] == ["US", *UNITS]


def test_the_same_seed_gives_the_same_run_and_another_does_not(full, forecast):
    assert compute(full).parts() == forecast.parts()
    assert compute(full, seed=2).totals != forecast.totals


def test_no_run_after_the_election(full):
    with pytest.raises(ValueError, match="over"):
        pipeline.compute(full, date(2028, 11, 8), seed=1)


# The command


@pytest.fixture(autouse=True)
def no_environment(monkeypatch):
    for name in (
        runs.WRITER_URL,
        "MODELS_DATABASE_URL",
        "MODELS_POLLS_DATABASE_URL",
        "MODELS_ARTIFACT_BUCKET",
        pipeline.RESULTS_SOURCES,
    ):
        monkeypatch.delenv(name, raising=False)


def run(capsys, *args: str) -> str:
    cli.main(list(args))
    return capsys.readouterr().out


def saved_run(capsys, folder, *args: str) -> str:
    out = run(capsys, "run", "--sims", str(SIMS), "--out", str(folder), *args)
    return re.search(r"Saved as (\S+)", out)[1]


def test_a_saved_run_comes_out_the_same_again(capsys, tmp_path, monkeypatch, full):
    monkeypatch.setattr(pipeline, "gather_database", lambda as_of: full)
    key = saved_run(capsys, tmp_path, "--as-of", "2026-12-26")
    document = json.loads(artifacts.LocalStore(tmp_path).get(key))
    assert document["run"]["seed"] == "20261226"
    monkeypatch.undo()
    assert "Exactly the same" in run(capsys, "rerun", key, "--out", str(tmp_path))


def test_why_a_forecast_moved(capsys, tmp_path, monkeypatch, full):
    monkeypatch.setattr(pipeline, "gather_database", lambda as_of: full)
    before = saved_run(capsys, tmp_path, "--as-of", "2026-12-26")
    worse = [replace(p, answers=(PollAnswer("Approve", 28.0), PollAnswer("Disapprove", 68.0))) for p in full.approval]
    monkeypatch.setattr(pipeline, "gather_database", lambda as_of: replace(full, approval=worse))
    after = saved_run(capsys, tmp_path, "--as-of", "2026-12-26")
    out = run(capsys, "why", before, after, "--metric", "margin:US", "--out", str(tmp_path))
    parts = dict(re.findall(r"^  (.+): ([+-][\d.]+)$", out, re.M))
    assert float(parts.pop("environment")) > 0, "a less popular Republican president helps Democrats"
    assert {float(v) for v in parts.values()} == {0.0}


def test_a_backtest_saves_its_scores_and_leaves_the_held_out_years_alone(capsys, tmp_path):
    out = run(capsys, "backtest", "--from-files", "--sims", "40", "--out", str(tmp_path))
    scores = json.loads(artifacts.LocalStore(tmp_path).get(re.search(r"Saved as (\S+)", out)[1]))
    assert {s["split"] for s in scores} == {"tuned_on"}
    assert max(s["year"] for s in scores) == 2014
    assert "held_out" not in out


@pytest.mark.parametrize(
    "args, message",
    [
        (["run"], "RESULTS_PROVIDER_ENABLED_IDS is not set"),
        (["run", "--publish"], "Publishing needs MODELS_WRITER_DATABASE_URL"),
        (["publish", "x"], "Publishing needs MODELS_WRITER_DATABASE_URL"),
    ],
)
def test_a_missing_setting_is_said(args, message, tmp_path):
    with pytest.raises(SystemExit, match=message):
        cli.main([*args, "--out", str(tmp_path)])


def test_publishing_needs_the_bucket(monkeypatch, tmp_path):
    monkeypatch.setenv(runs.WRITER_URL, "postgresql://nobody@127.0.0.1:1/none_test")
    with pytest.raises(SystemExit, match="needs the bucket"):
        cli.main(["run", "--publish", "--out", str(tmp_path)])


def test_a_run_from_files_never_goes_to_the_database(capsys, monkeypatch, tmp_path):
    monkeypatch.setenv(runs.WRITER_URL, "postgresql://nobody@127.0.0.1:1/none_test")
    assert saved_run(capsys, tmp_path, "--from-files").startswith("local:")


def test_a_stopped_run_is_marked_failed(monkeypatch, tmp_path):
    def stopped(as_of):
        os.kill(os.getpid(), signal.SIGTERM)

    monkeypatch.setattr(pipeline, "gather_database", stopped)
    before = signal.getsignal(signal.SIGTERM)
    try:
        with pytest.raises(SystemExit, match="Stopped"):
            cli.main(["run", "--out", str(tmp_path)])
    finally:
        signal.signal(signal.SIGTERM, before)
    record = json.loads(next((tmp_path / "runs").glob("*.json")).read_text())
    assert (record["status"], record["error_summary"]) == ("FAILED", "SystemExit: Stopped before it finished")


@pytest.mark.parametrize("args", [["--from-files"], ["--as-of", "2026-12-01"]])
def test_only_todays_database_run_can_be_published(args, monkeypatch, tmp_path):
    monkeypatch.setenv(runs.WRITER_URL, "postgresql://nobody@127.0.0.1:1/none_test")
    monkeypatch.setattr(cli, "store_from_env", lambda out: artifacts.BucketStore("b", None))
    with pytest.raises(SystemExit, match="can be published"):
        cli.main(["run", "--publish", *args, "--out", str(tmp_path)])


@pytest.mark.db
def test_a_run_from_the_database_to_the_database(capsys, tmp_path, monkeypatch):
    address = database_url(MAIN)
    monkeypatch.setenv("MODELS_DATABASE_URL", address)
    monkeypatch.setenv("MODELS_POLLS_DATABASE_URL", database_url(POLLS))
    monkeypatch.setenv(runs.WRITER_URL, address)
    monkeypatch.setenv(pipeline.RESULTS_SOURCES, "")
    monkeypatch.setattr(pipeline, "MODEL_KEY", "test-pipeline")
    key = saved_run(capsys, tmp_path)
    document = json.loads(artifacts.LocalStore(tmp_path).get(key))
    with psycopg.connect(address) as conn:
        stored = conn.execute(
            "SELECT status::text, published_at, artifacts->>'document' FROM model_runs WHERE id = %s",
            [document["run"]["id"]],
        ).fetchone()
        seats = conn.execute("SELECT count(*) FROM model_forecast WHERE run_id = %s", [document["run"]["id"]])
        assert stored == ("SUCCEEDED", None, key)
        assert seats.fetchone()[0] == len(document["forecasts"]) == 526
        for table in ("environment", "forecast", "forecast_totals", "lean", "nominee_effects", "poll_averages"):
            conn.execute(f"DELETE FROM model_{table} WHERE run_id = %s", [document["run"]["id"]])
        conn.execute("DELETE FROM model_runs WHERE id = %s", [document["run"]["id"]])
