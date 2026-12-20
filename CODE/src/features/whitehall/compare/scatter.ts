import type { CompareRow } from "../api/types";
import type { FactKey } from "./facts";
import { factInfo } from "./facts";
import type { Frame } from "./history";
import { directionOf, median, settled } from "./rows";

/** The numbers behind the chart of swing against one fact. Only compared places are drawn. */

export interface Dot { row: CompareRow; value: number; swing: number; x: number; y: number }
/** The axis covers this share of places. A handful of extreme ones would otherwise flatten all the rest. */
const COVERED = 0.99;
export interface Scatter {
  dots: Dot[];
  /** Compared places with no figure for this fact. Counted beside the chart. */
  missing: number;
  /** Places that moved further than the axis shows. They sit on its edge, and are counted beside the chart. */
  beyond: number;
  xTicks: Array<{ value: number; x: number }>;
  yTicks: Array<{ value: number; y: number }>;
  /** Median swing in the quarter of places with the lowest and highest figures. Null with too few places to quarter. */
  quarters: { lowest: number; highest: number } | null;
}

function linearTicks(low: number, high: number, count: number) {
  const rough = (high - low) / count || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((multiple) => multiple * power).find((size) => size >= rough)!;
  const ticks: number[] = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high + step / 1e6; tick += step) ticks.push(Number(tick.toPrecision(12)));
  return ticks;
}

export function buildScatter(rows: CompareRow[], key: FactKey, frame: Frame): Scatter {
  const { log } = factInfo(key);
  const scale = (value: number) => (log ? Math.log10(value) : value);
  const compared = rows.filter((row) => directionOf(row) !== "none");
  const known = compared.filter((row) => {
    const value = row.facts?.[key] ?? null;
    return value !== null && (!log || value > 0);
  });
  const values = known.map((row) => scale(row.facts![key]!));
  const least = values.reduce((a, b) => Math.min(a, b), Infinity), most = values.reduce((a, b) => Math.max(a, b), -Infinity);
  const margin = (most - least) * 0.03 || 0.5;
  const low = least - margin, high = most + margin;
  const sizes = known.map((row) => Math.abs(row.swing!)).sort((a, b) => a - b);
  const limit = Math.max(10, Math.ceil((sizes[Math.ceil(sizes.length * COVERED) - 1] ?? 0) / 10) * 10);
  const x = (value: number) => frame.left + ((value - low) / (high - low)) * (frame.right - frame.left);
  const y = (swing: number) => frame.top + ((limit - swing) / (2 * limit)) * (frame.bottom - frame.top);

  const dots = known
    .map((row, index) => ({ row, value: row.facts![key]!, swing: settled(row.swing!), x: x(values[index]), y: y(Math.max(-limit, Math.min(limit, row.swing!))) }))
    .sort((a, b) => a.value - b.value);
  const powers = Array.from({ length: 12 }, (_, index) => index - 2).filter((power) => power >= low && power <= high);
  const ticks = log ? powers.map((power) => ({ value: 10 ** power, at: power })) : linearTicks(low, high, frame.right - frame.left < 420 ? 4 : 8).map((value) => ({ value, at: value }));
  const quarter = Math.floor(dots.length / 4);
  const middle = (part: Dot[]) => settled(median(part.map((dot) => dot.swing))!);
  return {
    dots,
    missing: compared.length - known.length,
    beyond: sizes.filter((size) => size > limit).length,
    xTicks: dots.length ? ticks.map(({ value, at }) => ({ value, x: x(at) })) : [],
    yTicks: [limit, limit / 2, 0, -limit / 2, -limit].map((value) => ({ value, y: y(value) })),
    quarters: quarter >= 5 ? { lowest: middle(dots.slice(0, quarter)), highest: middle(dots.slice(-quarter)) } : null,
  };
}

/** The dot nearest a point on the chart, within reach of a finger or a pointer. */
export function nearestDot(dots: Dot[], x: number, y: number, reach = 16): Dot | null {
  let best: Dot | null = null, distance = reach * reach;
  for (const dot of dots) {
    const away = (dot.x - x) ** 2 + (dot.y - y) ** 2;
    if (away <= distance) { best = dot; distance = away; }
  }
  return best;
}
