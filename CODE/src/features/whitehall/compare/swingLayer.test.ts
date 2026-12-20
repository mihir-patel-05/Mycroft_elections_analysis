import { describe, expect, it } from "vitest";
import { byId, compareData, row, tally } from "./fixtures";
import { geographyChoices } from "./pairs";
import { bothSources, buildSwingLayer, placeStyle, swingFill } from "./swingLayer";

const moved = row("42017", "Bucks County", tally(50, 50), tally(54, 46));
const changed = row("09110", "Capitol Planning Region", null, tally(50, 50), { status: "boundaries-changed", state: "CT" });
const unopposed = row("42003", "Allegheny County", tally(50, 50), null, { status: "unopposed" });
const missing = row("02020", "Anchorage", null, null, { state: "AK" });
const rows = [moved, changed, unopposed, missing];
const choices = geographyChoices(byId("2020-president"), byId("2024-president"));

describe("the Swing layer", () => {
  it("uses the same steps for both parties", () => {
    const sizes = [0, 0.99, 1, 2.99, 3, 5.99, 6, 40];
    const toward = (sign: number) => sizes.map((size) => swingFill(size * sign));
    expect(toward(1)).toEqual(["zero", "zero", "d1", "d1", "d2", "d2", "d3", "d3"]);
    expect(toward(-1)).toEqual(toward(1).map((fill) => fill.replace("d", "r")));
  });

  it("never draws a place it can't compare as no change", () => {
    const styles = rows.slice(1).map(placeStyle);
    expect(styles.every((style) => style.pattern !== "solid")).toBe(true);
    expect(new Set(styles.map((style) => style.pattern)).size).toBe(3);
  });

  it("explains every pattern it draws and leaves filtered places plain", () => {
    const layer = buildSwingLayer(compareData(rows), rows.slice(0, 3), choices);
    const view = layer.views.county!;
    expect(view.styles.has("02020")).toBe(false);
    expect(view.fallback.pattern).toBe("none");
    expect(view.legend).toHaveLength(7 + 3);
    expect(view.legend.slice(7).map((item) => item.label)).toEqual(["Boundaries changed", "Not two-sided", "Outside your filters"]);
    expect(view.notes).toContain("Showing 3 of 4 counties.");
    for (const style of view.styles.values()) expect(view.legend.map((item) => item.style)).toContainEqual(style);
    expect(new Set(view.legend.map((item) => item.label)).size).toBe(view.legend.length);
  });

  it("says in words what the colour says", () => {
    const { describe: say } = buildSwingLayer(compareData(rows), [moved, changed], choices).views.county!;
    expect(say("42017")).toEqual({ title: "Bucks County, PA", lines: ["8.0 points toward Democrats", "2020 President: Tie. 2024 President: D+8.0."] });
    expect(say("09110").lines[0]).toBe("No swing: boundaries changed; not comparable.");
    expect(say("42003").lines.at(-1)).toBe("Outside your filters.");
    expect(say("99999").lines).toEqual(["Not in this comparison."]);
  });

  it("offers the kinds of place both elections have, and says why not the others", () => {
    const layer = buildSwingLayer(compareData(rows), rows, choices);
    expect(Object.keys(layer.views).sort()).toEqual(["county", "state"]);
    expect(layer.unavailable).toContain("We hold no results by House district for 2020 President or 2024 President.");
  });

  it("names both sources with the older time", () => {
    const to = { ...byId("2026-house"), source: { name: "civicAPI", url: null, asOf: "2026-11-28T00:00:00Z" } };
    expect(bothSources(byId("2020-president"), to)).toMatchObject({ name: "Test results file (2020 President); civicAPI (2026 House)", asOf: "2026-11-28T00:00:00Z" });
  });
});
