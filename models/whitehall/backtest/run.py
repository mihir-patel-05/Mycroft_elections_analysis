"""Every backtest in one call, and the tables in BACKTESTS.md.

uv run python -m whitehall.backtest.run              # the tuning years only
uv run python -m whitehall.backtest.run --held-out   # and the held-out ones: run once, after everything is final
"""

import argparse
from collections.abc import Sequence
from dataclasses import dataclass

import polars as pl

from whitehall.backtest import congress, president
from whitehall.backtest.congress import CongressTables, Coverage
from whitehall.backtest.scoring import RIVALS, Calls, calibration, pooled, split_of, surprises, years
from whitehall.common.results import results_from_files
from whitehall.common.runs import BacktestScore, git_commit
from whitehall.common.types import Office

SEED = 2028
N_SIMS = 10_000


@dataclass(frozen=True)
class Record:
    scores: list[BacktestScore]
    calls: list[Calls]
    coverage: list[Coverage]


def run(
    results: pl.DataFrame,
    *,
    held_out: bool = False,
    seed: int = SEED,
    n_sims: int = N_SIMS,
    tables: CongressTables | None = None,
) -> Record:
    """The tuning years, and the held-out ones too when `held_out` is set. Without it they are not even read."""
    tables = tables or CongressTables()
    scores: list[BacktestScore] = []
    calls: list[Calls] = []
    coverage: list[Coverage] = []
    settings = {"held_out": held_out, "seed": seed, "n_sims": n_sims}
    for office in Office:
        chosen = years(office, held_out=held_out)
        seen = results.filter(pl.col("year") <= max(chosen))
        for year in chosen:
            for days in president.HORIZONS if office == Office.PRESIDENT else congress.HORIZONS:
                if office == Office.PRESIDENT:
                    rows, made = president.score_year(seen, year, days, tables=tables.past, **settings)
                else:
                    rows, made, gaps = congress.score_year(seen, office, year, days, tables=tables, **settings)
                    coverage.append(gaps)
                scores += rows
                calls.append(made)
    return Record(scores, calls, coverage)


def run_all(results: pl.DataFrame, *, held_out: bool, seed: int = SEED, n_sims: int = N_SIMS) -> list[BacktestScore]:
    """The rows for `common.runs.finish_backtest`. METRICS in scoring.py says what each metric is."""
    return run(results, held_out=held_out, seed=seed, n_sims=n_sims).scores


# The report's tables, as Markdown


def _table(head: Sequence[str], rows: Sequence[Sequence[str]]) -> str:
    lines = [head, ["---"] * len(head), *rows]
    return "\n".join("| " + " | ".join(line) + " |" for line in lines)


def _number(value: float | None) -> str:
    return "–" if value is None else f"{value:.3f}" if abs(value) < 1 else f"{value:.2f}"


def summary_table(record: Record, office: Office, split: str, days: Sequence[int]) -> str:
    names = dict.fromkeys(s.metric.split("@")[0] for s in record.scores if s.office == office)
    rows = []
    for name in names:
        for day in days:
            p = pooled(record.scores, office, split, name, day)
            if p:
                numbers = [_number(p.value), *(_number(p.rivals.get(r)) for r in RIVALS)]
                rows.append([name, str(day), *numbers, str(p.n), str(p.elections)])
    return _table(["Score", "Days before", "Model", *RIVALS, "n", "Elections"], rows)


def year_table(record: Record, office: Office, metric: str, days: int) -> str:
    rows: dict[int, list[str]] = {}
    for s in record.scores:
        if (s.office, s.metric) == (office, f"{metric}@{days}d"):
            row = rows.setdefault(s.year, [str(s.year), s.split, str(s.n), _number(s.value)])
            row.append(_number(s.rival_value))
    names = dict.fromkeys(s.rival for s in record.scores if (s.office, s.metric) == (office, f"{metric}@{days}d"))
    return _table(["Year", "Split", "n", "Model", *(n or "" for n in names)], list(rows.values()))


def calibration_table(record: Record, office: Office, split: str, days: int) -> str:
    calls = [
        c for c in record.calls
        if (c.view.office, c.view.days_left) == (office, days) and split_of(office, c.view.year) == split
    ]  # fmt: skip
    rows = [
        [f"{b.low:.0%} to {b.high:.0%}", str(b.n), str(b.elections)]
        + ([f"{b.said:.0%}", f"{b.happened:.0%}"] if b.said is not None else ["too few", "too few"])
        for b in calibration(calls)
    ]
    return _table(["Favorite's chance", "Forecasts", "Elections", "Said, on average", "Won"], rows)


def surprise_table(record: Record, office: Office, days: int) -> str:
    rows = [
        [
            str(s.view.year),
            split_of(office, s.view.year),
            s.place,
            f"{s.chance:.1%}",
            f"{s.margin:+.1f}",
            f"{s.actual:+.1f}",
        ]
        for s in surprises([c for c in record.calls if (c.view.office, c.view.days_left) == (office, days)])
    ]
    return _table(["Year", "Split", "Place", "Chance of the loser", "Forecast, D minus R", "Result"], rows)


def coverage_table(record: Record, office: Office) -> str:
    rows = [
        [str(c.view.year), str(c.seats), str(c.scored), str(c.not_forecast), str(c.not_comparable), c.chamber or "yes"]
        for c in record.coverage
        if c.view.office == office and c.view.days_left == min(congress.HORIZONS)
    ]
    return _table(["Year", "Seats", "Scored", "No forecast", "No fair result", "Chance of control"], rows)


def report(record: Record) -> str:
    parts = []
    for office in Office:
        horizons = president.HORIZONS if office == Office.PRESIDENT else congress.HORIZONS
        parts.append(f"# {office}")
        for split in dict.fromkeys(s.split for s in record.scores if s.office == office):
            parts += [f"## {split}", summary_table(record, office, split, horizons)]
            parts += [f"Calibration, {d} days\n\n{calibration_table(record, office, split, d)}" for d in horizons]
        by_year = ("margin_rmse", "margin_bias_d", "brier", "called", "national_error")
        extra = ("winner_brier", "lean_rmse") if office == Office.PRESIDENT else ("chamber_brier", "seats_error")
        for metric in by_year + extra:
            for d in (max(horizons), min(horizons)):
                parts.append(f"By year, {metric}, {d} days\n\n{year_table(record, office, metric, d)}")
        for d in (max(horizons), min(horizons)):
            parts.append(f"Favorites at 90% or more that lost, {d} days\n\n{surprise_table(record, office, d)}")
        if office != Office.PRESIDENT:
            parts.append(coverage_table(record, office))
    return "\n\n".join(parts)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--held-out", action="store_true", help="also score the held-out years")
    held_out = parser.parse_args().held_out
    years_scored = "tuning and held-out years" if held_out else "tuning years only"
    print(f"commit {git_commit()}, seed {SEED}, {N_SIMS} simulations, {years_scored}\n")
    print(report(run(results_from_files(), held_out=held_out)))


if __name__ == "__main__":
    main()
