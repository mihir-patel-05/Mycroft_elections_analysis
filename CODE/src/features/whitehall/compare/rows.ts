import type { CompareRow, CompareStatus, PlaceFacts } from "../api/types";
import type { ChipKind } from "../ui/parts";
import { points } from "../format";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import { FACTS, type FactKey } from "./facts";
import type { Ranges, Sort, SortKey, Toward } from "./params";

/** Filtering, sorting and counting a comparison's rows. Everything here works on the rows the API sent. */

export const stateName = (code: string) => (code === "DC" ? "District of Columbia" : STATE_NAMES[code] ?? code);

/** Each reason a place has no swing, in words. Never shown as zero. */
export const LEFT_OUT: Record<Exclude<CompareStatus, "compared">, { label: string; why: string; chip: ChipKind }> = {
  redrawn: { label: "Redrawn", why: "district lines were redrawn between the two elections", chip: "hatch" },
  "boundaries-changed": { label: "Boundaries changed", why: "boundaries changed; not comparable", chip: "hatch" },
  unopposed: { label: "Not two-sided", why: "in one of the two elections, only one of the two major parties ran, or neither did", chip: "hatch" },
  "no-contest": { label: "No race", why: "no race for this office in one of the two years", chip: "plain" },
  "no-result": { label: "No result", why: "the source has no result here", chip: "dash" },
};
export type LeftOutStatus = keyof typeof LEFT_OUT;
export const LEFT_OUT_ORDER = Object.keys(LEFT_OUT) as LeftOutStatus[];

/** Less than a two-hundredth of a point is rounding, not a move. */
const FLAT = 0.005;
export const settled = (swing: number) => (Math.abs(swing) < FLAT ? 0 : swing);
export function directionOf(row: CompareRow): Toward {
  if (row.status !== "compared" || row.swing === null) return "none";
  const swing = settled(row.swing);
  return swing === 0 ? "same" : swing > 0 ? "D" : "R";
}

/** "4.2 toward D", for a table cell. `swing()` in format.ts is the full sentence. */
export function shortSwing(value: number) {
  const swing = settled(value);
  return swing === 0 ? "No change" : `${points(swing)} toward ${swing > 0 ? "D" : "R"}`;
}

/** Percent change in votes cast. Only where the place is the same place in both elections. */
export function votesChange(row: CompareRow): number | null {
  if (row.status !== "compared" || !row.from?.total || !row.to) return null;
  return (row.to.total / row.from.total - 1) * 100;
}
export function changeText(value: number | null) {
  if (value === null) return null;
  const size = Math.abs(value).toFixed(1);
  return size === "0.0" ? "0.0%" : `${value > 0 ? "+" : "−"}${size}%`;
}

const inRange = (value: number, { min, max }: { min: number | null; max: number | null }) => (min === null || value >= min) && (max === null || value <= max);

/** The state and kind-of-place filters. `unknown` counts places dropped because a filtered figure is missing. */
export function filterPlaces(rows: CompareRow[], state: string | null, ranges: Ranges) {
  const filters = Object.entries(ranges) as Array<[FactKey, NonNullable<Ranges[FactKey]>]>;
  let unknown = 0;
  const kept = rows.filter((row) => {
    if (state && row.state !== state) return false;
    if (filters.some(([key]) => (row.facts?.[key] ?? null) === null)) {
      unknown += 1;
      return false;
    }
    return filters.every(([key, range]) => inRange(row.facts![key]!, range));
  });
  return { rows: kept, unknown };
}

/** Every word typed must appear in the place's name, state or code. */
export function searchRows(rows: CompareRow[], text: string, toward: Toward | null) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length && !toward) return rows;
  return rows.filter((row) => {
    if (toward && directionOf(row) !== toward) return false;
    const haystack = `${row.name} ${row.state} ${stateName(row.state)} ${row.place}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

const FACT_KEYS = new Set<SortKey>(FACTS.map((fact) => fact.key));
function sortValue(row: CompareRow, key: SortKey): number | string | null {
  switch (key) {
    case "change": return row.swing === null ? null : Math.abs(row.swing);
    case "swing": return row.swing;
    case "from": return row.marginFrom;
    case "to": return row.marginTo;
    case "votes": return row.to?.total ?? null;
    case "votesChange": return votesChange(row);
    case "place": return row.name;
    case "state": return stateName(row.state);
    case "status": return row.status === "compared" ? (row.provisional ? "1" : "0") : LEFT_OUT[row.status].label;
    default: return FACT_KEYS.has(key) ? row.facts?.[key as keyof PlaceFacts] ?? null : null;
  }
}

const words = new Intl.Collator("en-US", { numeric: true });
/** Places with no value go last whichever way the column is sorted. Ties go by name, then state. */
export function sortRows(rows: CompareRow[], { key, descending }: Sort): CompareRow[] {
  const sign = descending ? -1 : 1;
  return rows
    .map((row) => ({ row, value: sortValue(row, key) }))
    .sort((a, b) => {
      if (a.value !== b.value) {
        if (a.value === null) return 1;
        if (b.value === null) return -1;
        const order = typeof a.value === "string" ? words.compare(a.value, b.value as string) : a.value - (b.value as number);
        if (order) return order * sign;
      }
      return words.compare(a.row.name, b.row.name) || words.compare(a.row.state, b.row.state);
    })
    .map(({ row }) => row);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export interface Summary {
  total: number;
  compared: number;
  toward: { D: number; R: number; same: number };
  median: number | null;
  leftOut: Array<{ status: LeftOutStatus; count: number }>;
  /** Compared places that use a result not yet certified. */
  provisional: number;
}
export function summarise(rows: CompareRow[]): Summary {
  const toward = { D: 0, R: 0, same: 0 };
  const counts = new Map<CompareStatus, number>();
  const swings: number[] = [];
  let provisional = 0;
  for (const row of rows) {
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
    const direction = directionOf(row);
    if (direction === "none") continue;
    toward[direction] += 1;
    swings.push(row.swing!);
    if (row.provisional) provisional += 1;
  }
  const middle = median(swings);
  return {
    total: rows.length,
    compared: swings.length,
    toward,
    median: middle === null ? null : settled(middle),
    leftOut: LEFT_OUT_ORDER.filter((status) => counts.get(status)).map((status) => ({ status, count: counts.get(status)! })),
    provisional,
  };
}
