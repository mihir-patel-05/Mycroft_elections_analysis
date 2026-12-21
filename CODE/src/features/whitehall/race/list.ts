import { raceLabel, raceState, STATE_NAMES } from "@/features/war-room/raceCodes";
import type { LiveBoard, LiveRace } from "@/features/war-room/results/liveResults";
import { awaitingRunoff, decidingCount, headline, isUnopposed, partyMargin, type Holder } from "./words";

export type Chamber = "all" | "senate" | "house";
export type Status = "all" | "called" | "not-called" | "certified" | "not-certified" | "runoff" | "recount" | "contested" | "unopposed" | "not-reported";
export type Sort = "race" | "closest" | "called" | "votes";

export const STATUSES: Array<[Status, string]> = [
  ["all", "Any status"], ["called", "Called"], ["not-called", "Not called"], ["certified", "Certified"], ["not-certified", "Not certified"],
  ["runoff", "Runoff"], ["recount", "Recount"], ["contested", "Contested"], ["unopposed", "Unopposed"], ["not-reported", "Not reported yet"],
];
export const SORTS: Array<[Sort, string]> = [["race", "By state and district"], ["closest", "Closest first"], ["called", "Latest call first"], ["votes", "Most votes first"]];

export interface ListParams { chamber: Chamber; state: string | null; status: Status; sort: Sort; q: string }
export const DEFAULT_LIST: ListParams = { chamber: "all", state: null, status: "all", sort: "race", q: "" };

const oneOf = <T extends string>(value: string | null, options: Array<[T, string]> | T[], fallback: T): T => {
  const keys = options.map((option) => (Array.isArray(option) ? option[0] : option));
  return keys.includes(value as T) ? (value as T) : fallback;
};

/** The list's filters from the address. Anything it doesn't know falls back to the default. */
export function readListParams(search: URLSearchParams): ListParams {
  const state = search.get("state")?.toUpperCase() ?? null;
  return {
    chamber: oneOf<Chamber>(search.get("chamber"), ["all", "senate", "house"], "all"),
    state: state && STATE_NAMES[state] ? state : null,
    status: oneOf(search.get("status"), STATUSES, "all"),
    sort: oneOf(search.get("sort"), SORTS, "race"),
    q: search.get("q")?.slice(0, 80) ?? "",
  };
}

/** The address for a set of filters; defaults are left out so a plain list is just /races. */
export function writeListParams(params: ListParams): URLSearchParams {
  const next = new URLSearchParams();
  if (params.chamber !== "all") next.set("chamber", params.chamber);
  if (params.state) next.set("state", params.state);
  if (params.status !== "all") next.set("status", params.status);
  if (params.sort !== "race") next.set("sort", params.sort);
  if (params.q.trim()) next.set("q", params.q.trim());
  return next;
}

export interface ListRow {
  code: string;
  label: string;
  house: boolean;
  state: string;
  race: LiveRace | undefined;
  /** "Democratic hold, D+1.6", or what kept the race from a result. */
  result: string;
  /** Democratic minus Republican share in the deciding count; null when it isn't a two-party race or has no votes. */
  margin: number | null;
  votes: number | null;
  calledAt: string | null;
  flags: Set<Exclude<Status, "all">>;
  /** Lower-case words to search: code, state, district and candidates. */
  text: string;
}

/** One row per race code, reported or not, so a race without a result is listed and says so. */
export function listRows(codes: string[], board: LiveBoard | null, holderOf: (code: string) => Holder | null): ListRow[] {
  return codes.map((code) => {
    const race = board?.races.get(code);
    const state = raceState(code);
    const count = race ? decidingCount(race) : null;
    const call = race?.calls.find((item) => item.kind === "WINNER") ?? null;
    const flags = new Set<Exclude<Status, "all">>();
    const reported = Boolean(race && race.totalVotes > 0) || Boolean(race && isUnopposed(race));
    if (!reported) flags.add("not-reported");
    flags.add(call ? "called" : "not-called");
    flags.add(race?.certified ? "certified" : "not-certified");
    if (race?.runoff || (race && awaitingRunoff(race).length)) flags.add("runoff");
    if (race?.finalStatus?.status === "RECOUNT") flags.add("recount");
    if (race?.finalStatus?.status === "CONTESTED") flags.add("contested");
    if (race && isUnopposed(race)) flags.add("unopposed");
    const label = raceLabel(code);
    return {
      code,
      label,
      house: !code.endsWith("-SEN"),
      state,
      race,
      result: race ? headline(race, holderOf(code)) : "Not reported yet",
      margin: count && count.total > 0 ? partyMargin(count) : null,
      votes: race && race.totalVotes > 0 ? race.totalVotes : null,
      calledAt: call?.calledAt ?? null,
      flags,
      text: [code, label, STATE_NAMES[state] ?? "", ...(race?.candidates.map((candidate) => candidate.name) ?? [])].join(" ").toLowerCase(),
    };
  });
}

/** The rows the filters keep, in the chosen order. Ties fall back to the race order so the list never jumps. */
export function shownRows(rows: ListRow[], params: ListParams): ListRow[] {
  const words = params.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kept = rows.filter((row) =>
    (params.chamber === "all" || (params.chamber === "house") === row.house)
    && (!params.state || row.state === params.state)
    && (params.status === "all" || row.flags.has(params.status))
    && words.every((word) => row.text.includes(word)));
  const order = new Map(rows.map((row, index) => [row.code, index]));
  const byRace = (a: ListRow, b: ListRow) => order.get(a.code)! - order.get(b.code)!;
  const last = (value: number | null) => (value === null ? Infinity : value);
  const compare: Record<Sort, (a: ListRow, b: ListRow) => number> = {
    race: byRace,
    closest: (a, b) => last(a.margin === null ? null : Math.abs(a.margin)) - last(b.margin === null ? null : Math.abs(b.margin)) || byRace(a, b),
    called: (a, b) => (b.calledAt ?? "").localeCompare(a.calledAt ?? "") || byRace(a, b),
    votes: (a, b) => (b.votes ?? -1) - (a.votes ?? -1) || byRace(a, b),
  };
  return [...kept].sort(compare[params.sort]);
}

/** "Called · Certified · Recount" for the status column. */
export function statusText(row: ListRow): string {
  if (row.flags.has("not-reported")) return "Not reported yet";
  const words = [row.flags.has("certified") ? "Certified" : row.flags.has("called") ? "Called, not certified" : "Not called"];
  if (row.flags.has("runoff")) words.push(row.race?.runoff ? "Decided in a runoff" : "To a runoff");
  if (row.flags.has("recount")) words.push("Recount");
  if (row.flags.has("contested")) words.push("Contested");
  return words.join(" · ");
}

/** Every race by state, the Senate race first and then the districts in order. */
export function raceOrder(codes: string[]): string[] {
  const rank = (code: string) => (code.endsWith("-SEN") ? -1 : Number(code.slice(3)));
  return [...codes].sort((a, b) => a.slice(0, 2).localeCompare(b.slice(0, 2)) || rank(a) - rank(b));
}
