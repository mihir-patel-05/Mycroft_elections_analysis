import { describe, expect, it } from "vitest";
import { row, tally } from "./fixtures";
import { changeText, directionOf, filterPlaces, searchRows, shortSwing, sortRows, summarise, votesChange } from "./rows";
import type { Tally } from "../api/types";

const towardD = row("42017", "Bucks County", tally(50, 50), tally(60, 60 - 20, 0));
const towardR = row("42091", "Montgomery County", tally(60, 40), tally(55, 45), { facts: { population: 800_000, density: 1_700, medianIncome: 100_000, bachelors: 50 } });
const same = row("42001", "Adams County", tally(40, 60), tally(80, 120), { provisional: true });
const redrawn = row("NC-03", "North Carolina 3", null, null, { status: "redrawn", facts: null });
const unopposed = row("PA-03", "Pennsylvania 3", tally(90, 10), null, { status: "unopposed" });
const rows = [towardD, towardR, same, redrawn, unopposed];
const names = (list: typeof rows) => list.map((item) => item.name);

describe("a comparison's rows", () => {
  it("counts every place once, as a move, no move or a reason", () => {
    expect(summarise(rows)).toEqual({
      total: 5, compared: 3, toward: { D: 1, R: 1, same: 1 }, median: 0, provisional: 1,
      leftOut: [{ status: "redrawn", count: 1 }, { status: "unopposed", count: 1 }],
    });
    expect(summarise([redrawn])).toMatchObject({ compared: 0, median: null });
  });

  it("gives the mirror image when the parties are swapped", () => {
    const flip = (votes: Tally | null) => votes && tally(votes.r, votes.d, votes.o);
    const swapped = rows.map((item) => ({ ...row(item.place, item.name, flip(item.from), flip(item.to)), status: item.status, provisional: item.provisional }));
    const before = summarise(rows), after = summarise(swapped);
    expect(after.toward).toEqual({ D: before.toward.R, R: before.toward.D, same: before.toward.same });
    expect(after.median).toBeCloseTo(-before.median!);
    expect(shortSwing(4.2)).toBe("4.2 toward D");
    expect(shortSwing(-4.2)).toBe("4.2 toward R");
  });

  it("treats a rounding crumb as no change, for neither party", () => {
    const crumb = { ...same, swing: 1e-12 };
    expect(directionOf(crumb)).toBe("same");
    expect(shortSwing(-1e-12)).toBe("No change");
  });

  it("filters by state and figures, and counts places whose figure is unknown", () => {
    expect(names(filterPlaces(rows, "PA", {}).rows)).toEqual(["Bucks County", "Montgomery County", "Adams County", "Pennsylvania 3"]);
    const dense = filterPlaces(rows, null, { density: { min: 1_000, max: null } });
    expect(names(dense.rows)).toEqual(["Montgomery County"]);
    expect(dense.unknown).toBe(1);
  });

  it("finds places by name, state or code, and by direction", () => {
    expect(names(searchRows(rows, "bucks pennsyl", null))).toEqual(["Bucks County"]);
    expect(names(searchRows(rows, "42091", null))).toEqual(["Montgomery County"]);
    expect(names(searchRows(rows, "", "none"))).toEqual(["North Carolina 3", "Pennsylvania 3"]);
    expect(names(searchRows(rows, "", "D"))).toEqual(["Bucks County"]);
  });

  it("keeps missing values last in both directions", () => {
    expect(names(sortRows(rows, { key: "swing", descending: true }))).toEqual(["Bucks County", "Adams County", "Montgomery County", "North Carolina 3", "Pennsylvania 3"]);
    expect(names(sortRows(rows, { key: "swing", descending: false }))).toEqual(["Montgomery County", "Adams County", "Bucks County", "North Carolina 3", "Pennsylvania 3"]);
    expect(names(sortRows(rows, { key: "change", descending: true })).slice(0, 2)).toEqual(["Bucks County", "Montgomery County"]);
  });

  it("shows a change in votes only where the place is the same place", () => {
    expect(changeText(votesChange(same))).toBe("+100.0%");
    expect(changeText(-4)).toBe("−4.0%");
    expect(votesChange({ ...same, status: "redrawn" })).toBeNull();
    expect(changeText(votesChange(unopposed))).toBeNull();
  });

  it("sorts 3,200 places in under 100 ms", () => {
    const many = Array.from({ length: 3_200 }, (_, index) => row(String(index).padStart(5, "0"), `County ${(index * 7919) % 3_200}`, tally(50, 50), tally(50 + (index % 37), 50)));
    sortRows(many, { key: "place", descending: false });
    const start = performance.now();
    sortRows(many, { key: "place", descending: true });
    sortRows(many, { key: "swing", descending: true });
    expect((performance.now() - start) / 2).toBeLessThan(100);
  });
});
