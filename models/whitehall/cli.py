"""The command that runs everything: `whitehall-forecast --help`, or models/README.md.

Nothing here publishes on its own. A run goes to the database only when MODELS_WRITER_DATABASE_URL is set, and onto the
site only with `--publish` or `whitehall-forecast publish <run id>`.
"""

import argparse
import json
import logging
import os
import signal
import sys
import traceback
from collections.abc import Sequence
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from whitehall import pipeline
from whitehall.backtest import run as backtests
from whitehall.common import database, runs
from whitehall.common.artifacts import ArtifactStore, LocalStore, store_from_env
from whitehall.common.contract import RunInfo, check, to_document
from whitehall.common.results import results_from_files
from whitehall.congress.tables import election_day
from whitehall.forecast.why import RunInputs, why_it_moved

log = logging.getLogger("whitehall")


def today() -> date:
    return datetime.now(UTC).date()


def _writer_url() -> str:
    url = os.environ.get(runs.WRITER_URL)
    if not url:
        raise SystemExit(f"Publishing needs {runs.WRITER_URL}")
    return url


def summary(document: dict[str, Any]) -> str:
    """The run in a few lines, for the log."""
    run, environment = document["run"], document["environment"]
    lines = [
        f"Run {run['id']}, as of {run['asOf']}, {run['nSims']:,} simulations, seed {run['seed']}",
        f"National margin (D minus R): {environment['margin']:+.1f}, give or take {environment['sd']:.1f}",
    ]
    for total in document["totals"]:
        chances = f"D {total['winProbabilityD']:.1%}, R {total['winProbabilityR']:.1%}"
        lines.append(
            f"{total['office'].title()}: {chances}{' (experimental)' if total['extras'].get('experimental') else ''}"
        )
    unknown = sum(seat["status"] == "insufficient_data" for seat in document["forecasts"])
    if unknown:
        lines.append(f"{unknown} seats have too little data for a forecast")
    lines += [f"No {name.replace('_', ' ')} found" for name, day in run["inputDates"].items() if day is None]
    return "\n".join(lines)


def run_forecast(args: argparse.Namespace) -> None:
    as_of = args.as_of or today()
    # A run from files has no polls and no 2026 results, so it never goes near the database.
    database_url = None if args.from_files else os.environ.get(runs.WRITER_URL)
    store = store_from_env(args.out)
    if args.publish:
        _writer_url()
        if isinstance(store, LocalStore):
            raise SystemExit("Publishing needs the bucket (MODELS_ARTIFACT_*), so the run's files last")
        if as_of != today() or args.from_files:
            # Results, revised GDP and the field are read as they are now, so an earlier day would be given hindsight.
            raise SystemExit("Only today's run, from the database, can be published")
    seed = int(as_of.strftime("%Y%m%d")) if args.seed is None else args.seed
    with runs.running(
        pipeline.MODEL_KEY,
        pipeline.MODEL_VERSION,
        as_of=as_of,
        election_day=pipeline.ELECTION_DAY,
        seed=seed,
        n_sims=args.sims,
        store=store,
        database_url=database_url,
    ) as run:
        inputs = pipeline.gather_files() if args.from_files else pipeline.gather_database(as_of)
        runs.save_inputs(run, pipeline.to_save(inputs), pipeline.newest(inputs, as_of))
        forecast = pipeline.compute(inputs, as_of, seed=seed, n_sims=args.sims)
        runs.save_simulations(run, forecast.draws)
        document = runs.finish(run, **forecast.parts())
    print(summary(document))
    print(f"Saved as {run.artifacts['document']}")
    if args.publish and database_url:
        runs.publish(database_url, run.id)
        print("Published")


def _saved(store: ArtifactStore, key: str) -> tuple[dict[str, Any], pipeline.Inputs, date]:
    """A past run's document, the inputs it read and its day."""
    document = json.loads(store.get(key))
    check(document, "forecast-run")
    saved = runs.load_inputs(store, document["run"]["artifacts"]["inputs"], pipeline.SHAPES)
    return document, pipeline.from_saved(saved), date.fromisoformat(document["run"]["asOf"])


def rerun(args: argparse.Namespace) -> None:
    """Computes a past run again from its saved inputs, and says whether every number came out the same."""
    document, inputs, as_of = _saved(store_from_env(args.out), args.document)
    info = runs.from_json(RunInfo, document["run"])
    forecast = pipeline.compute(inputs, as_of, seed=info.seed, n_sims=info.n_sims)
    again = to_document(info, **forecast.parts())
    print(summary(again))
    different = [name for name in document if document[name] != again[name]]
    if different:
        raise SystemExit(f"Not the same as the saved run: {', '.join(different)}")
    print("Exactly the same as the saved run")


def why(args: argparse.Namespace) -> None:
    store = store_from_env(args.out)
    sides: list[RunInputs] = []
    for key in (args.before, args.after):
        document, inputs, as_of = _saved(store, key)
        sides.append(pipeline.estimates(inputs, as_of))
    run = document["run"]
    moved = why_it_moved(*sides, args.metric, seed=int(run["seed"]), n_sims=run["nSims"])
    scale, unit = (100, "%") if args.metric.startswith("win:") else (1, " points")
    print(f"{args.metric}: {scale * moved.before:.2f}{unit} to {scale * moved.after:.2f}{unit}")
    for factor, part in moved.parts.items():
        print(f"  {factor.replace('_', ' ')}: {scale * part:+.2f}")


def backtest(args: argparse.Namespace) -> None:
    """Scores past elections and saves the scores as a run of their own."""
    if args.from_files:
        results = results_from_files()
    else:
        with database.read_only() as conn:
            results = database.past_results(conn)
    with runs.running(
        f"{pipeline.MODEL_KEY}-backtest",
        pipeline.MODEL_VERSION,
        as_of=today(),
        seed=args.seed,
        n_sims=args.sims,
        store=store_from_env(args.out),
        database_url=os.environ.get(runs.WRITER_URL),
    ) as run:
        runs.save_inputs(
            run,
            {"results": results, "settings": pipeline.SETTINGS},
            {"results": election_day(int(results["year"].max()))},
        )
        record = backtests.run(results, held_out=args.held_out, seed=args.seed, n_sims=args.sims)
        runs.finish_backtest(run, record.scores)
    print(backtests.report(record))
    print(f"\nSaved as {run.artifacts['scores']}")


def publish(args: argparse.Namespace) -> None:
    print(f"Published at {runs.publish(_writer_url(), args.run_id).isoformat()}")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="whitehall-forecast", description="Whitehall's 2028 forecasting models")
    commands = parser.add_subparsers(required=True, metavar="command")

    def command(name: str, function: Any, help: str) -> argparse.ArgumentParser:
        sub = commands.add_parser(name, help=help, description=help)
        sub.set_defaults(function=function)
        sub.add_argument("--out", default="out", help="folder for files when no bucket is set (default: out)")
        return sub

    run = command("run", run_forecast, "Run every model for today and save the result, unpublished.")
    run.add_argument("--as-of", type=date.fromisoformat, metavar="YYYY-MM-DD", help="default: today, UTC")
    run.add_argument("--seed", type=int, help="default: the day as a number, 20261226")
    run.add_argument("--sims", type=int, default=pipeline.N_SIMS)
    run.add_argument("--from-files", action="store_true", help="read no database: the repository's files alone")
    run.add_argument("--publish", action="store_true", help="show the run on the site. It can't be undone.")

    again = command("rerun", rerun, "Compute a saved run again and check that nothing differs.")
    again.add_argument("document", help="the run's artifacts.document")

    moved = command("why", why, "Say which input moved the forecast between two saved runs.")
    moved.add_argument("before", help="the earlier run's artifacts.document")
    moved.add_argument("after", help="the later run's artifacts.document")
    moved.add_argument("--metric", default="win:president", help="win:president, win:PA, margin:US or margin:PA")

    scored = command("backtest", backtest, "Score the models on past elections, each forecast from earlier ones only.")
    scored.add_argument("--held-out", action="store_true", help="also the years no setting was chosen on")
    scored.add_argument("--seed", type=int, default=backtests.SEED)
    scored.add_argument("--sims", type=int, default=backtests.N_SIMS)
    scored.add_argument("--from-files", action="store_true", help="read no database: the repository's files alone")

    out = command("publish", publish, "Show a finished run on the site. It can't be undone.")
    out.add_argument("run_id")
    return parser


def main(argv: Sequence[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stderr)
    args = _parser().parse_args(argv)
    # What a container gets when it is stopped. As an exception, the run is still marked failed.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit("Stopped before it finished"))
    try:
        args.function(args)
    except Exception as error:
        # Not the whole traceback: its messages could show an address or a row.
        where = traceback.extract_tb(error.__traceback__)[-1]
        raise SystemExit(f"{runs.scrub(error)} ({Path(where.filename).name}:{where.lineno})") from None


if __name__ == "__main__":
    main()
