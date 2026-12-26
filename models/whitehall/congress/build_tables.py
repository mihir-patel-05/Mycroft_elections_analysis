"""Rebuild the who-held-the-seat tables in models/data from unitedstates/congress-legislators (public domain, CC0).

    uv run python -m whitehall.congress.build_tables FOLDER

FOLDER holds legislators-historical.json, legislators-current.json and executive.json, downloaded from
https://unitedstates.github.io/congress-legislators/. A forecast never runs this; it reads the committed tables.
"""

import csv
import json
import sys
from datetime import date
from pathlib import Path

from whitehall.common.places import STATES
from whitehall.common.results import PAST_RESULTS
from whitehall.congress.names import same_person

DATA = Path(__file__).resolve().parents[2] / "data"
FIRST_DAY = {"sen": "1976-01-01", "rep": "2001-01-01"}
"""House tenures start where the checked district lines do (lines.py)."""

Row = dict[str, str | int]


def _caucus(entry: dict) -> str:
    """The party a member sits with: D, R, or empty for an independent who sits with neither."""
    return {"Democrat": "D", "Republican": "R"}.get(entry.get("caucus") or entry["party"], "")


def tenures(people: list[dict], kind: str) -> list[Row]:
    """One row per unbroken stretch in one seat with one party. A party switch or a new seat starts another row."""
    rows: list[Row] = []
    for person in people:
        name = person["name"]
        given = " ".join(name[k] for k in ("first", "middle", "nickname") if name.get(k))
        for term in person["terms"]:
            if term["type"] != kind or term["end"] < FIRST_DAY[kind] or term["state"] not in STATES:
                continue
            seat = f"{term['state']}-{term['class']}" if kind == "sen" else f"{term['state']}-{term['district']:02d}"
            for part in term.get("party_affiliations") or [term]:
                row: Row = {
                    "seat": seat, "last": name["last"], "given": given, "caucus": _caucus(part),
                    "start": part["start"], "end": part["end"], "appointed": int(term.get("how") == "appointment"),
                }  # fmt: skip
                before = rows[-1] if rows else None
                if before and all(before[k] == row[k] for k in ("seat", "last", "given", "caucus", "appointed")):
                    gap = date.fromisoformat(str(row["start"])) - date.fromisoformat(str(before["end"]))
                    if gap.days < 60:
                        before["end"] = row["end"]
                        continue
                rows.append(row)
    return sorted(rows, key=lambda r: (r["seat"], r["start"]))


def independents(office: str, held: list[Row]) -> list[Row]:
    """Winners the results file under neither party, with the party they then sat with."""
    rows: list[Row] = []
    for path in sorted(PAST_RESULTS.glob(f"{office}-[0-9]*.json")):
        data = json.loads(path.read_text())
        year = data["year"]
        if office == "house" and year < 2002:
            continue
        for place, races in data["states" if office == "senate" else "districts"].items():
            for race in races:
                top = max(race["candidates"], key=lambda c: c.get("votes") or 0)
                if top["party"] != "O":
                    continue
                for h in held:
                    here = str(h["seat"]).startswith(place) and str(h["start"]) < f"{year + 1}-02-01" < str(h["end"])
                    if here and h["caucus"] and same_person(top["name"], str(h["last"]), str(h["given"])):
                        rows.append(
                            {"year": year, "place": place, "special": int(race["special"]), "name": top["name"],
                             "caucus": h["caucus"], "votes": top["votes"]}
                        )  # fmt: skip
    return rows


def senate_specials(held: list[Row]) -> list[Row]:
    """Which seat each special election was for: the one its winner then sat in."""
    rows: list[Row] = []
    for path in sorted(PAST_RESULTS.glob("senate-[0-9]*.json")):
        data = json.loads(path.read_text())
        for state, races in data["states"].items():
            found: set[int] = set()
            for race in [r for r in races if r["special"]]:
                for h in held:
                    here = str(h["seat"]).startswith(state) and str(h["start"]) < f"{data['year'] + 1}-02-01" < str(
                        h["end"]
                    )
                    if here and any(
                        same_person(c["name"], str(h["last"]), str(h["given"])) for c in race["candidates"]
                    ):
                        found.add(int(str(h["seat"])[-1]))
            if any(r["special"] for r in races):
                rows.append({"year": data["year"], "state": state, "class": "/".join(map(str, sorted(found)))})
    return rows


def midterm_presidents(executive: list[dict]) -> list[Row]:
    rows: list[Row] = []
    for year in range(1978, 2027, 4):
        for person in executive:
            for term in person["terms"]:
                if term["type"] == "prez" and term["start"] <= f"{year}-11-01" < term["end"]:
                    rows.append({"year": year, "president_party": term["party"][0]})
    return rows


def _write(name: str, rows: list[Row]) -> None:
    with (DATA / name).open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(name, len(rows))


def main(folder: Path) -> None:
    people = [p for f in ("historical", "current") for p in json.loads((folder / f"legislators-{f}.json").read_text())]
    senators, members = tenures(people, "sen"), tenures(people, "rep")
    _write("senate_history_holders.csv", senators)
    _write("house_holders.csv", members)
    _write("senate_history_independents.csv", independents("senate", senators))
    _write("house_independents.csv", independents("house", members))
    _write("senate_history_specials.csv", senate_specials(senators))
    _write("house_midterm_presidents.csv", midterm_presidents(json.loads((folder / "executive.json").read_text())))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
