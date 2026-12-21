import { describe, expect, it } from "vitest";
import { changedStyles, DARK_TEXT, LIGHT_TEXT, textOn, toState } from "./paint";

describe("painting a layer", () => {
  it("keeps hatching, waiting, dashes and outlines apart", () => {
    expect(toState({ fill: "dem", pattern: "hatch" })).toMatchObject({ fill: "dem", hatch: true, wait: false, dash: false });
    expect(toState({ fill: "zero", pattern: "waiting" })).toMatchObject({ hatch: false, wait: true });
    expect(toState({ fill: "paper", pattern: "missing" })).toMatchObject({ dash: true, fill: "paper-2" });
    expect(toState({ fill: "paper", pattern: "open" })).toMatchObject({ dash: true, fill: "paper" });
    expect(toState({ fill: "zero", pattern: "solid", outline: "ink" })).toMatchObject({ edge: true, dot: false });
  });

  it("sends only the places that changed", () => {
    const painted = new Map<string, string>();
    const fallback = { fill: "paper", pattern: "none" } as const;
    const places = ["MI", "OH", "PA"];
    const before = new Map([["MI", { fill: "dem", pattern: "hatch" } as const]]);
    expect(changedStyles(places, { styles: before, fallback }, painted)).toHaveLength(3);
    expect(changedStyles(places, { styles: before, fallback }, painted)).toEqual([]);
    const after = new Map([["MI", { fill: "dem", pattern: "solid" } as const]]);
    expect(changedStyles(places, { styles: after, fallback }, painted)).toEqual([["MI", { fill: "dem", pattern: "solid" }]]);
  });

  it("picks text that reads on each fill", () => {
    expect(textOn("#1F56B3")).toBe(LIGHT_TEXT);
    expect(textOn("#DC6428")).toBe(DARK_TEXT);
    expect(textOn("#E4E6E1")).toBe(DARK_TEXT);
  });
});
