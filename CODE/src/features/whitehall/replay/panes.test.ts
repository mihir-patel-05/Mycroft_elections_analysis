import { describe, expect, it } from "vitest";
import type { CountRow } from "../api/types";
import { pricePath, roundUp, scale, stepPath } from "./chartPaths";
import { buildAxis } from "./axis";
import { countAt, sortCount, summarise } from "./count";
import { buildCount, buildNight, et } from "./fixture";
import { keyAction } from "./keys";

describe("keys", () => {
  const press = (key: string, more = {}) => ({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, ...more });
  it("plays, steps, jumps between calls and goes to the ends", () => {
    expect([" ", "ArrowLeft", "ArrowRight", "Home", "End", "a"].map((key) => keyAction(press(key), "none"))).toEqual(["toggle", "back", "forward", "start", "end", null]);
    expect(["ArrowLeft", "ArrowRight"].map((key) => keyAction(press(key, { shiftKey: true }), "none"))).toEqual(["previous-call", "next-call"]);
  });
  it("leaves boxes, menus and the map alone", () => {
    for (const key of [" ", "ArrowLeft", "Home", "End"]) expect(keyAction(press(key), "own-keys")).toBe(null);
  });
  it("lets Space press a focused button", () => {
    expect([keyAction(press(" "), "button"), keyAction(press("ArrowRight"), "button")]).toEqual([null, "forward"]);
  });
  it("leaves the browser's shortcuts and handled keys alone", () => {
    for (const more of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { defaultPrevented: true }]) expect(keyAction(press("ArrowLeft", more), "none")).toBe(null);
  });
});

describe("chart lines", () => {
  const axis = buildAxis([0, 100, 200, 300, 400]);
  const y = (value: number) => value;
  it("holds each value until the next snapshot, then steps", () => {
    expect(stepPath([[0, 5], [100, 8]], [], 400, axis, y)).toBe("M0 5H250V8H1000");
  });
  it("stops at a gap and starts again at the next snapshot", () => {
    expect(stepPath([[0, 5], [300, 8]], [[100, 300]], 400, axis, y)).toBe("M0 5H250M750 8H1000");
  });
  it("stops at a gap that runs to the end", () => expect(stepPath([[0, 5]], [[200, 400]], 400, axis, y)).toBe("M0 5H500"));
  it("draws nothing for no snapshots", () => expect(stepPath([], [], 400, axis, y)).toBe(""));
  it("draws prices as separate dots, and none for a missing price", () => {
    const path = pricePath([[0, 10, 1], [100, null, 2], [200, 30, 3]], "d", axis, y);
    expect(path).toBe("M0 10h.01M500 30h.01");
    expect(path).not.toMatch(/[HLV]/);
  });
  it("puts the top value at the top and holds values inside the frame", () => {
    const at = scale(0, 100, 100, 10);
    expect([at(100), at(0), at(50), at(900)]).toEqual([10, 90, 50, 10]);
  });
  it("rounds a scale up", () => expect([0, 7, 183_000, 200_000, 1_100_000].map(roundUp)).toEqual([1, 10, 200_000, 200_000, 2_000_000]));
});

describe("how the count came in", () => {
  const row = (patch: Partial<CountRow> = {}): CountRow => ({
    place: "PA", name: "Pennsylvania", state: "PA", finalTotal: 200, certified: false, pollsClose: 100, p50: { at: 200 }, p90: { at: 300 }, p99: null,
    marginAt10: 10, finalMargin: 5, shift: -5, wentDown: false, gaps: [[250, 300]], points: [[150, 0, 0, 0], [200, 100, 60, 40], [300, 180, 90, 85]], ...patch,
  });
  it("divides votes at the moment by the final count", () => {
    expect(countAt(row(), 220)).toEqual({ share: 50, votes: 100, margin: 20, asOf: 200, open: false, stale: false });
  });
  it("tells polls open and no votes yet apart, and never says 0%", () => {
    expect(countAt(row(), 50)).toMatchObject({ share: null, votes: null, margin: null, open: true });
    expect(countAt(row(), 160)).toMatchObject({ share: null, votes: null, open: false });
  });
  it("keeps the last snapshot during a gap and says it is old", () => expect(countAt(row(), 260)).toMatchObject({ votes: 100, asOf: 200, stale: true }));
  it("sorts missing values last both ways", () => {
    const lines = [row({ name: "A", p99: null }), row({ name: "B", p99: { at: 9 } }), row({ name: "C", p99: { from: 5, to: 20 } })].map((item) => ({ row: item, now: countAt(item, 220) }));
    expect(sortCount(lines, "p99", 1).map((line) => line.row.name)).toEqual(["C", "B", "A"]);
    expect(sortCount(lines, "p99", -1).map((line) => line.row.name)).toEqual(["B", "C", "A"]);
  });
  it("sums up the places, leaving untimed ones out of the median and counting them", () => {
    const lines = [row(), row({ p90: { at: 500 } }), row({ p90: { from: 1, to: 2 } }), row({ pollsClose: null })].map((item) => ({ row: item, now: countAt(item, 300) }));
    expect(summarise(lines)).toEqual({ share: 90, past: { p50: 4, p90: 4, p99: 0 }, medianTo90: 300, timed: 2 });
    expect(summarise([])).toEqual({ share: null, past: { p50: 0, p90: 0, p99: 0 }, medianTo90: null, timed: 0 });
  });
  it("works on a whole chamber from the fixture", () => {
    const count = buildCount(buildNight(), "senate", null);
    if (count.available !== true) throw new Error("expected a count");
    expect(count.rows).toHaveLength(35);
    const lines = count.rows.map((item) => ({ row: item, now: countAt(item, et(17 * 24)) }));
    expect(summarise(lines).past.p99).toBe(35);
    expect(count.rows.some((item) => item.p50 && "from" in item.p50 || item.p90 && "from" in item.p90)).toBe(true);
  });
});
