import { describe, expect, it } from "vitest";
import { ratingBin } from "@/features/simulator/model";
import { mapColors, ramp, type MapTokens } from "./mapColors";

const LIGHT: MapTokens = {
  paper: "#F7F8F7", "paper-2": "#ECEEEC", ink: "#121517", "ink-2": "#3A4043", "ink-3": "#596063", hair: "#C6CAC3", zero: "#DFE2DB",
  dem: "#1F56B3", rep: "#DC6428", oth: "#7B8087", d1: "#C5D3EE", d2: "#7F9FDA", d3: "#2F5FB8", r1: "#F3CDB9", r2: "#E49466", r3: "#B8501F",
  q1: "#E4E6E1", q2: "#C2C6C0", q3: "#969C97", q4: "#666D6C", q5: "#33393B",
};

describe("map colours", () => {
  it("spreads a ramp evenly and keeps its ends", () => {
    expect(ramp(["#000000", "#ffffff"], 3)).toEqual(["#000000", "#808080", "#ffffff"]);
    expect(ramp(["#000000", "#808080", "#ffffff"], 5)).toEqual(["#000000", "#404040", "#808080", "#c0c0c0", "#ffffff"]);
  });

  it("gives each party the same number of steps, weakest first", () => {
    const { past, odds } = mapColors(LIGHT);
    for (const party of ["D", "R", "O"]) {
      expect(Object.keys(past).filter((bin) => bin.startsWith(party))).toHaveLength(5);
      expect(Object.keys(odds).filter((bin) => bin.startsWith(party))).toHaveLength(4);
    }
    expect(past.D0).toBe(LIGHT.d1.toLowerCase());
    expect(past.R4).toBe(LIGHT.r3.toLowerCase());
  });

  it("paints a safe seat strongest in the simulator, whose bins count down from safe", () => {
    const { simulator } = mapColors(LIGHT);
    expect(simulator[ratingBin("D", "safe")]).toBe(LIGHT.d3.toLowerCase());
    expect(simulator[ratingBin("R", "lean")]).toBe(LIGHT.r1.toLowerCase());
  });

  it("picks the text colour that reads on a fill", () => {
    const { textOn } = mapColors(LIGHT);
    expect(textOn(LIGHT.d1)).toBe(LIGHT.ink);
    expect(textOn(LIGHT.d3)).toBe(LIGHT.paper);
  });
});
