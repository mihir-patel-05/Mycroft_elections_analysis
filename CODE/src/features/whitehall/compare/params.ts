import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type { ElectionId, Geography, PlaceId } from "../api/types";
import { placeKind } from "../paths";
import { FACTS, type FactKey } from "./facts";

/**
 * The compare screen's settings live in the address, so a link opens the same view. A value that makes no sense
 * falls back to its default instead of failing.
 */

/** Whole numbers, ends included. Null is open-ended. */
export interface Range { min: number | null; max: number | null }
export type Ranges = Partial<Record<FactKey, Range>>;
/** "change" is the size of the swing, whichever party it was toward. */
export type SortKey = "change" | "place" | "state" | "from" | "to" | "swing" | "votes" | "votesChange" | "status" | FactKey;
export interface Sort { key: SortKey; descending: boolean }
export type Toward = "D" | "R" | "same" | "none";

export interface CompareParams {
  from: ElectionId | null;
  to: ElectionId | null;
  geo: Geography | null;
  state: string | null;
  place: PlaceId | null;
  sort: Sort;
  ranges: Ranges;
  text: string;
  toward: Toward | null;
  /** The chart's measure. */
  x: FactKey;
  layer: string;
}

const GEOGRAPHIES: Geography[] = ["state", "district", "county"];
const SORTS: SortKey[] = ["change", "place", "state", "from", "to", "swing", "votes", "votesChange", "status", ...FACTS.map((fact) => fact.key)];
const TOWARD: Toward[] = ["D", "R", "same", "none"];
export const SWING_LAYER = "swing";
/** The largest change first, toward either party, so neither party's gains open the list. */
export const DEFAULT_SORT: Sort = { key: "change", descending: true };
const DEFAULT_X: FactKey = "bachelors";

const oneOf = <T extends string>(value: string | null, allowed: readonly T[]) => (allowed.includes(value as T) ? (value as T) : null);

export function parseRange(value: string | null): Range | null {
  const match = /^(\d{0,9})-(\d{0,9})$/.exec(value ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  return { min: match[1] ? Number(match[1]) : null, max: match[2] ? Number(match[2]) : null };
}
export const rangeText = (range: Range | null | undefined) => (range && (range.min !== null || range.max !== null) ? `${range.min ?? ""}-${range.max ?? ""}` : null);

export function parseSort(value: string | null): Sort {
  const key = oneOf(value?.replace(/^-/, "") ?? null, SORTS);
  return key ? { key, descending: value!.startsWith("-") } : DEFAULT_SORT;
}
export const sortText = (sort: Sort) => (sort.key === DEFAULT_SORT.key ? null : `${sort.descending ? "-" : ""}${sort.key}`);

export function readParams(search: URLSearchParams): CompareParams {
  const place = search.get("place");
  const state = search.get("state");
  const ranges: Ranges = {};
  for (const fact of FACTS) {
    const range = parseRange(search.get(fact.param));
    if (range) ranges[fact.key] = range;
  }
  return {
    from: search.get("from"),
    to: search.get("to"),
    geo: oneOf(search.get("geo"), GEOGRAPHIES),
    state: state && placeKind(state) === "state" ? state : null,
    place: place && placeKind(place) ? place : null,
    sort: parseSort(search.get("sort")),
    ranges,
    text: search.get("q") ?? "",
    toward: oneOf(search.get("toward"), TOWARD),
    x: FACTS.find((fact) => fact.param === search.get("x"))?.key ?? DEFAULT_X,
    layer: search.get("layer") ?? SWING_LAYER,
  };
}

/** The changed settings as query values. Null removes one, and defaults are left out so links stay short. */
export function writeParams(search: URLSearchParams, changes: Partial<CompareParams>): URLSearchParams {
  const next = new URLSearchParams(search);
  const set = (key: string, value: string | null | undefined) => (value ? next.set(key, value) : next.delete(key));
  if ("from" in changes) set("from", changes.from);
  if ("to" in changes) set("to", changes.to);
  if ("geo" in changes) set("geo", changes.geo);
  if ("state" in changes) set("state", changes.state);
  if ("place" in changes) set("place", changes.place);
  if (changes.sort) set("sort", sortText(changes.sort));
  if (changes.ranges) for (const fact of FACTS) set(fact.param, rangeText(changes.ranges[fact.key]));
  if ("text" in changes) set("q", changes.text);
  if ("toward" in changes) set("toward", changes.toward);
  if (changes.x) set("x", changes.x === DEFAULT_X ? null : FACTS.find((fact) => fact.key === changes.x)!.param);
  if (changes.layer) set("layer", changes.layer === SWING_LAYER ? null : changes.layer);
  return next;
}

/** `push` adds a step to the back button. Use it for a different comparison, not for a filter or a selection. */
export type SetParams = (changes: Partial<CompareParams>, push?: boolean) => void;

export function useCompareParams(): [CompareParams, SetParams] {
  const [search, setSearch] = useSearchParams();
  const params = useMemo(() => readParams(search), [search]);
  const update = useCallback<SetParams>(
    (changes, push = false) => setSearch((current) => writeParams(current, changes), { replace: !push, preventScrollReset: true }),
    [setSearch],
  );
  return [params, update];
}
