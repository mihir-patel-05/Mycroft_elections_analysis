import type { Epoch } from "../api/types";
import type { Axis } from "./axis";
import type { PricePoint } from "./engine";

/** Charts are drawn 1000 units wide and stretched to fit; heights are in pixels. */
export const CHART_WIDTH = 1000;
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * A stepped line: each value holds until the next stored snapshot. Where the record has a gap the line stops at
 * the start of the gap and begins again at the next snapshot. Nothing is drawn between them.
 */
export function stepPath(points: Array<[Epoch, number]>, gaps: Array<[Epoch, Epoch]>, end: Epoch, axis: Axis, y: (value: number) => number): string {
  const x = (at: Epoch) => round(axis.x(at) * CHART_WIDTH);
  let path = "";
  points.forEach(([at, value], index) => {
    const next = points[index + 1];
    const until = next ? next[0] : end;
    const gap = gaps.find(([from]) => from >= at && from < until);
    const previous = points[index - 1];
    const broken = !previous || gaps.some(([from]) => from >= previous[0] && from < at);
    path += broken ? `M${x(at)} ${round(y(value))}` : `V${round(y(value))}`;
    path += `H${x(gap ? gap[0] : until)}`;
  });
  return path;
}

/** One separate dot for each hourly price. Never joined: we do not know what happened between the hours. */
export function pricePath(points: PricePoint[], side: "d" | "r", axis: Axis, y: (value: number) => number): string {
  return points.flatMap(([hour, d, r]) => {
    const value = side === "d" ? d : r;
    return value === null ? [] : [`M${round(axis.x(hour) * CHART_WIDTH)} ${round(y(value))}h.01`];
  }).join("");
}

export const scale = (min: number, max: number, height: number, pad = 6) => (value: number) =>
  pad + (1 - (Math.min(max, Math.max(min, value)) - min) / (max - min)) * (height - pad * 2);

/** A round number at or above `value`, for the top of a scale. */
export function roundUp(value: number): number {
  const size = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return [1, 2, 5, 10].map((step) => step * size).find((top) => top >= value)!;
}
