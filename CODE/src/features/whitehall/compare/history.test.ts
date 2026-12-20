import { describe, expect, it } from "vitest";
import type { PlaceData, PlaceElection } from "../api/types";
import { result, tally } from "./fixtures";
import { decidingResults, defaultPair, historyChart, pickedResults, placeChange, resultLabel, resultText, splitByLines } from "./history";

const place = (id: string, kind: PlaceData["place"]["kind"], elections: PlaceElection[]): PlaceData => ({ place: { id, kind, name: id, state: "PA" }, elections, facts: null, factsSource: null });
const now = result("2026-house", tally(52, 48), { provisional: true });
const recent = result("2024-house", tally(48, 52));
const old = result("2022-house", tally(60, 40), { earlierLines: true });
const district = place("PA-07", "district", [now, recent, old]);
const frame = { left: 0, right: 600, top: 0, bottom: 200 };

describe("one place's results", () => {
  it("keeps results on earlier district lines apart and never compares across them", () => {
    expect(splitByLines(district)).toEqual({ current: [now, recent], earlier: [old] });
    expect(placeChange(district, old, now)).toMatchObject({ reason: expect.stringContaining("District lines changed; not comparable.") });
    expect(placeChange(district, recent, now)).toEqual({ swing: 8, votesChange: 0 });
    const chart = historyChart(district, frame);
    expect(chart.joins.map((pair) => pair.map((mark) => mark.result.election.year))).toEqual([[2024, 2026]]);
    expect(chart.earlierTo).toBeGreaterThan(chart.years[0].x);
    expect(chart.earlierTo).toBeLessThan(chart.years[1].x);
  });

  it("says unopposed and no result in words, names them, and breaks the line there", () => {
    const unopposed = result("2024-house", tally(100, 0), { status: "unopposed", margin: null });
    const data = place("PA-03", "district", [now, unopposed, result("2022-house", tally(60, 40))]);
    expect([resultText(unopposed), resultText(result("2024-house", null)), resultText(now)]).toEqual(["Unopposed", "No result", "D+4.0"]);
    expect(placeChange(data, unopposed, now)).toMatchObject({ reason: expect.stringContaining("both a Democrat and a Republican") });
    const chart = historyChart(data, frame);
    expect(chart.undrawn).toEqual([unopposed]);
    expect(chart.joins).toEqual([]);
  });

  it("uses the runoff and the regular race where one election has several results", () => {
    const general = result("2024-house", tally(49, 50, 1));
    const runoff = result("2024-house", tally(51, 49), { stage: "runoff" });
    const special = result("2024-house", tally(40, 60), { special: true, stage: "runoff" });
    expect(decidingResults(place("GA", "state", [special, general, runoff]))).toEqual([runoff]);
    expect([...pickedResults(place("GA", "state", [special, general, runoff]), ["2024-house"])]).toEqual([runoff]);
    expect(resultLabel(special)).toBe("2024 House, special runoff");
  });

  it("opens on the newest pair for one office, then on any pair", () => {
    expect(defaultPair(district)).toEqual({ from: recent, to: now });
    const county = place("42017", "county", [now, result("2024-president", tally(50, 50))]);
    expect(defaultPair(county)?.from.election.id).toBe("2024-president");
    expect(defaultPair(place("AK", "state", [now]))).toBeNull();
  });

  it("gives both parties the same height", () => {
    const { grid, marks } = historyChart(place("PA", "state", [result("2024-president", tally(60, 40)), result("2020-president", tally(40, 60))]), frame);
    expect(grid.map((line) => line.value)).toEqual([20, 10, 0, -10, -20]);
    expect(marks.map((mark) => Math.abs(mark.y - 100))).toEqual([100, 100]);
  });
});
