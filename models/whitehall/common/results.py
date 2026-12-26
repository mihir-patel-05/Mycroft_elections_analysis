"""Past results as the models read them: one row per race, two-party margins, and what is missing said out loud."""

import json
from pathlib import Path

import polars as pl

REPO = Path(__file__).resolve().parents[3]
PAST_RESULTS = REPO / "CODE" / "public" / "data" / "past-results"

SCHEMA = {
    "office": pl.String,  # PRESIDENT, SENATE, HOUSE
    "year": pl.Int32,
    "place": pl.String,  # "PA", "PA-07"
    "state": pl.String,
    "special": pl.Boolean,
    "stage": pl.String,  # GENERAL, RUNOFF
    "votes_d": pl.Int64,  # every Democrat on the ballot added together; null when unknown
    "votes_r": pl.Int64,
    "votes_o": pl.Int64,
    "name_d": pl.String,  # the leading candidate of each party
    "name_r": pl.String,
    "contested": pl.Boolean,  # both parties have votes, so there is a two-party margin
    "margin": pl.Float64,  # two-party points, D minus R; null when not contested
}


def two_party_margin(d: float | None, r: float | None) -> float | None:
    if not d or not r:
        return None
    return 100 * (d - r) / (d + r)


def _row(office: str, year: int, place: str, special: bool, stage: str, d, r, o, name_d, name_r) -> dict:
    margin = two_party_margin(d, r)
    return {
        "office": office, "year": year, "place": place, "state": place[:2], "special": special, "stage": stage,
        "votes_d": d, "votes_r": r, "votes_o": o, "name_d": name_d, "name_r": name_r,
        "contested": margin is not None, "margin": margin,
    }  # fmt: skip


def _race_rows(office: str, year: int, place: str, races: list[dict]) -> list[dict]:
    rows = []
    for race in races:
        votes: dict[str, int | None] = {}
        names: dict[str, str | None] = {}
        for party in "DRO":
            running = [c for c in race["candidates"] if c["party"] == party]
            counts = [c["votes"] for c in running if c.get("votes") is not None]
            votes[party] = sum(counts) if counts else None
            leader = max(running, key=lambda c: c.get("votes") or 0, default=None)
            names[party] = leader["name"] if leader else None
        stage = "RUNOFF" if race["stage"].upper().startswith("RUN") else "GENERAL"
        rows.append(
            _row(
                office,
                year,
                place,
                bool(race["special"]),
                stage,
                votes["D"],
                votes["R"],
                votes["O"],
                names["D"],
                names["R"],
            )
        )
    return rows


def results_from_files(folder: Path = PAST_RESULTS) -> pl.DataFrame:
    """1976 to 2024 from the files the site itself uses. 2026 is only in the database (common/database.py)."""
    rows: list[dict] = []
    for path in sorted(folder.glob("president-[0-9]*.json")):
        data = json.loads(path.read_text())
        for state, entry in data["states"].items():
            d, r, o = entry["votes"]
            who = data["candidates"]
            rows.append(_row("PRESIDENT", data["year"], state, False, "GENERAL", d, r, o, who["D"], who["R"]))
    for office, key in (("senate", "states"), ("house", "districts")):
        for path in sorted(folder.glob(f"{office}-[0-9]*.json")):
            data = json.loads(path.read_text())
            for place, races in data[key].items():
                rows.extend(_race_rows(office.upper(), data["year"], place, races))
    return pl.DataFrame(rows, schema=SCHEMA).sort("office", "year", "place", "special", "stage")


def national_margins(results: pl.DataFrame) -> dict[int, float]:
    """The presidential popular vote, two-party points, by year."""
    totals = (
        results.filter(pl.col("office") == "PRESIDENT", pl.col("place").str.len_chars() == 2)
        .group_by("year")
        .agg(pl.col("votes_d").sum(), pl.col("votes_r").sum())
        .sort("year")
    )
    return {y: 100 * (d - r) / (d + r) for y, d, r in totals.iter_rows()}


def swap_parties(results: pl.DataFrame) -> pl.DataFrame:
    """The same history with the parties exchanged, for the party-swap tests."""
    return (
        results.rename({"votes_d": "votes_r", "votes_r": "votes_d", "name_d": "name_r", "name_r": "name_d"})
        .with_columns(-pl.col("margin"))
        .select(list(SCHEMA))
    )
