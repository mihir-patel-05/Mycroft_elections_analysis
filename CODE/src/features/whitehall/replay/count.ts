import type { CountRow, Epoch, Milestone } from "../api/types";
import { lastBy, within } from "./engine";

/** One place in "How the count came in" at a moment. */
export interface CountMoment {
  /** Percentage of the final count. Null before the first votes. */
  share: number | null;
  votes: number | null;
  margin: number | null;
  asOf: Epoch | null;
  /** The last polls have not closed yet. */
  open: boolean;
  /** Inside a gap: the numbers are from before it. */
  stale: boolean;
}

export function countAt(row: CountRow, at: Epoch): CountMoment {
  const point = row.points[lastBy(row.points.length, (index) => row.points[index][0], at)];
  const open = row.pollsClose !== null && at < row.pollsClose;
  if (!point || point[1] === 0) return { share: null, votes: null, margin: null, asOf: null, open, stale: false };
  const [asOf, votes, d, r] = point;
  return { share: row.finalTotal > 0 ? (votes / row.finalTotal) * 100 : null, votes, margin: ((d - r) / votes) * 100, asOf, open, stale: within(row.gaps, at) };
}

export type CountSort = "name" | "share" | "p50" | "p90" | "p99" | "now" | "final" | "shift";
export interface CountLine { row: CountRow; now: CountMoment }

/** When a milestone was reached, for sorting: a range sorts by its start. */
const reached = (value: Milestone) => (!value ? null : "at" in value ? value.at : value.from);
const sortValue = ({ row, now }: CountLine, key: CountSort): string | number | null => {
  switch (key) {
    case "name": return row.name;
    case "share": return now.share;
    case "now": return now.margin;
    case "final": return row.finalMargin;
    case "shift": return row.shift;
    default: return reached(row[key]);
  }
};

/** Places with no value for the column go last whichever way it is sorted: missing is not the lowest. */
export function sortCount(lines: CountLine[], key: CountSort, direction: 1 | -1): CountLine[] {
  return [...lines].sort((a, b) => {
    const [x, y] = [sortValue(a, key), sortValue(b, key)];
    if (x === null || y === null) return x === y ? a.row.name.localeCompare(b.row.name) : x === null ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * direction || a.row.name.localeCompare(b.row.name);
  });
}

export interface CountSummary {
  share: number | null;
  past: { p50: number; p90: number; p99: number };
  /** Seconds from the last polls closing to 90%, for the middle place. `timed` places have both times. */
  medianTo90: number | null;
  timed: number;
}

export function summarise(lines: CountLine[]): CountSummary {
  const final = lines.reduce((total, { row }) => total + row.finalTotal, 0);
  const votes = lines.reduce((total, { now }) => total + (now.votes ?? 0), 0);
  const past = (share: number) => lines.filter(({ now }) => now.share !== null && now.share >= share).length;
  const times = lines.flatMap(({ row }) => (row.p90 && "at" in row.p90 && row.pollsClose !== null ? [row.p90.at - row.pollsClose] : [])).sort((a, b) => a - b);
  const middle = times.length >> 1;
  return {
    share: votes > 0 && final > 0 ? (votes / final) * 100 : null,
    past: { p50: past(50), p90: past(90), p99: past(99) },
    medianTo90: !times.length ? null : times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2,
    timed: times.length,
  };
}
