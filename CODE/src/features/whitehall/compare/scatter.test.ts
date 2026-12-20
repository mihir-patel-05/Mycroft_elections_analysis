import { describe, expect, it } from "vitest";
import { row, tally } from "./fixtures";
import { buildScatter, nearestDot } from "./scatter";

const frame = { left: 0, right: 600, top: 0, bottom: 200 };
const place = (index: number, gain: number, density: number | null) =>
  row(String(index).padStart(5, "0"), `County ${index}`, tally(50, 50), tally(50 + gain, 50 - gain), { facts: { population: 1_000, density, medianIncome: null, bachelors: 10 + index } });

describe("swing against a fact", () => {
  const rows = Array.from({ length: 40 }, (_, index) => place(index, index < 20 ? -2 : 3, 10 ** (index % 4)));

  it("draws compared places with a figure and counts the rest", () => {
    const none = row("02020", "Anchorage", null, null);
    const chart = buildScatter([...rows, place(90, 1, null), none], "density", frame);
    expect(chart.dots).toHaveLength(40);
    expect(chart.missing).toBe(1);
    expect(chart.xTicks.map((tick) => tick.value)).toEqual([1, 10, 100, 1_000]);
    expect(buildScatter(rows, "medianIncome", frame)).toMatchObject({ dots: [], missing: 40, xTicks: [], quarters: null });
  });

  it("puts no change in the middle and gives both parties the same room", () => {
    const { yTicks } = buildScatter(rows, "bachelors", frame);
    expect(yTicks.map((tick) => tick.value)).toEqual([10, 5, 0, -5, -10]);
    expect(yTicks[2].y).toBe(100);
  });

  it("keeps a few extreme places from flattening the rest, and counts them", () => {
    const many = Array.from({ length: 200 }, (_, index) => place(index, index === 0 ? 45 : 2, 10));
    const chart = buildScatter(many, "bachelors", frame);
    expect(chart.beyond).toBe(1);
    expect(chart.yTicks[0].value).toBe(10);
    expect(Math.min(...chart.dots.map((dot) => dot.y))).toBe(0);
  });

  it("summarises the lowest and highest quarters", () => {
    expect(buildScatter(rows, "bachelors", frame).quarters).toEqual({ lowest: -4, highest: 6 });
    expect(buildScatter(rows.slice(0, 8), "bachelors", frame).quarters).toBeNull();
  });

  it("finds the dot under a pointer and nothing in empty space", () => {
    const { dots } = buildScatter(rows, "bachelors", frame);
    expect(nearestDot(dots, dots[5].x + 2, dots[5].y - 2)).toBe(dots[5]);
    expect(nearestDot(dots, dots[5].x, dots[5].y + 60)).toBeNull();
  });
});
