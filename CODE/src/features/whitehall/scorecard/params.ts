import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { normaliseRaceCode, STATE_NAMES } from "@/features/war-room/raceCodes";
import type { Office, RaceCode, SignalId } from "../api/types";
import type { Outcome } from "./scores";

/** The years the switch offers. Only 2026 is scored; the API says why the others are not. */
export const YEARS = [2026, 2024, 2020] as const;
export type Year = (typeof YEARS)[number];

export interface Cutoff { iso: string; label: string; why: string }
/** Each is 6:00 PM Eastern. Clocks went back on Nov 1, 2026, so the October ones are an hour earlier in UTC. */
export const CUTOFFS: Cutoff[] = [
  { iso: "2026-11-03T23:00:00Z", label: "Election night", why: "The last value before the first polls closed. This is the usual setting." },
  { iso: "2026-11-02T23:00:00Z", label: "1 day before", why: "What each signal said on the evening before Election Day." },
  { iso: "2026-10-27T22:00:00Z", label: "7 days before", why: "What each signal said with a week of campaigning left." },
  { iso: "2026-10-20T22:00:00Z", label: "14 days before", why: "What each signal said two weeks out. Our stored prices start on Oct 10, 2026, so fewer races may have one." },
];
export const DEFAULT_CUTOFF = CUTOFFS[0];
/** "2026-11-03T23:00:00Z" and "2026-11-03T23:00:00.000Z" are the same moment. */
export const findCutoff = (iso: string) => CUTOFFS.find((item) => Date.parse(item.iso) === Date.parse(iso)) ?? null;

export type SortKey = "race" | "margin" | `${SignalId}.value` | `${SignalId}.error`;
export interface Sort { key: SortKey; descending: boolean }
export const DEFAULT_SORT: Sort = { key: "race", descending: false };
const SORT_KEYS: readonly string[] = ["race", "margin", "kalshi-price.value", "kalshi-price.error", "poll-average.value", "poll-average.error"] satisfies SortKey[];

export type ResultFilter = "certified" | "provisional" | `${SignalId}:${Outcome}`;
const RESULTS: readonly string[] = ["certified", "provisional",
  ...(["kalshi-price", "poll-average"] satisfies SignalId[]).flatMap((id) => [`${id}:right`, `${id}:wrong`, `${id}:level`, `${id}:none`])];

export interface Filters {
  office: Exclude<Office, "president"> | null;
  state: string | null;
  result: ResultFilter | null;
  text: string;
}
export interface ScorecardParams extends Filters {
  year: Year;
  /** Null for the default, so a plain address stays plain. */
  cutoff: string | null;
  race: RaceCode | null;
  sort: Sort;
}

export const writeSort = ({ key, descending }: Sort) => `${descending ? "-" : ""}${key}`;
function readSort(text: string | null): Sort {
  const descending = text?.startsWith("-") ?? false;
  const key = text?.slice(descending ? 1 : 0) ?? "";
  return SORT_KEYS.includes(key) ? { key: key as SortKey, descending } : DEFAULT_SORT;
}
/** The earliest the API takes. The latest is the default: a later price would already have seen votes. */
const EARLIEST = "2026-10-01T04:00:00Z";
/** A cut-off as the contract writes it, or null when it is the default or not a time the API takes. */
function readCutoff(text: string | null): string | null {
  const at = text ? Date.parse(text) : NaN;
  if (!(at >= Date.parse(EARLIEST) && at < Date.parse(DEFAULT_CUTOFF.iso))) return null;
  return new Date(at).toISOString().replace(".000Z", "Z");
}

/** Anything in the address that makes no sense is ignored, never an error. */
export function readParams(search: URLSearchParams): ScorecardParams {
  const year = YEARS.find((item) => String(item) === search.get("year")) ?? YEARS[0];
  const office = search.get("office");
  const state = search.get("state")?.toUpperCase() ?? "";
  const result = search.get("result") ?? "";
  return {
    year,
    cutoff: readCutoff(search.get("cutoff")),
    race: normaliseRaceCode(search.get("race") ?? undefined),
    sort: readSort(search.get("sort")),
    office: office === "senate" || office === "house" ? office : null,
    state: STATE_NAMES[state] ? state : null,
    result: RESULTS.includes(result) ? (result as ResultFilter) : null,
    text: search.get("q") ?? "",
  };
}

export type ParamKey = "year" | "cutoff" | "race" | "sort" | "office" | "state" | "result" | "q";
export type ParamPatch = Partial<Record<ParamKey, string | null>>;
/** Empty values and defaults are left out. Everything else in the address is kept. */
export function patchParams(search: URLSearchParams, patch: ParamPatch): URLSearchParams {
  const next = new URLSearchParams(search);
  for (const [key, value] of Object.entries(patch)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

export const NO_FILTERS: ParamPatch = { office: null, state: null, result: null, q: null };

/** The screen's state, kept in the address so a copied link opens the same view. */
export function useScorecardParams() {
  const [search, setSearch] = useSearchParams();
  const params = useMemo(() => readParams(search), [search]);
  const set = useCallback((patch: ParamPatch) => setSearch((current) => patchParams(current, patch), { replace: true }), [setSearch]);
  return { params, set };
}
