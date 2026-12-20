import type { LiveBoard } from "@/features/war-room/results/liveResults";
import { raceLabel, raceState } from "@/features/war-room/raceCodes";
import { groupOf, isOpen, RACE_CODES } from "./status";

/**
 * Certification by state, from each race's own record. No feed reports certification: editors enter it from each
 * state's page, so until they do there is nothing to count, and the screen says so instead of "0 of 50".
 */

export type StateStanding = "certified" | "awaiting" | "open";

export interface StateCertification {
  state: string;
  races: number;
  certified: number;
  /** Races not settled: still counting, in a recount or contest, waiting for a runoff, or not reported. */
  open: string[];
  standing: StateStanding;
  /** YYYY-MM-DD, the state's legal deadline to certify, with where it comes from. */
  deadline: { date: string; sourceUrl: string | null } | null;
  /** ISO time of the latest certification recorded in the state. */
  certifiedAt: string | null;
}

export function statesCertification(board: LiveBoard): StateCertification[] {
  const states = new Map<string, StateCertification>();
  for (const code of RACE_CODES) {
    const state = raceState(code);
    const row = states.get(state) ?? { state, races: 0, certified: 0, open: [], standing: "awaiting", deadline: null, certifiedAt: null };
    const race = board.races.get(code);
    row.races++;
    if (race?.certified) {
      row.certified++;
      const at = race.finalStatus?.effectiveAt ?? null;
      if (at && (!row.certifiedAt || at > row.certifiedAt)) row.certifiedAt = at;
    }
    // A certified first round whose runoff is still to come is certified, and still open.
    if (isOpen(race) && groupOf(race) !== "stable") row.open.push(raceLabel(code));
    const deadline = race?.finalStatus?.certificationDeadline;
    if (deadline && !row.deadline) row.deadline = { date: deadline, sourceUrl: race.finalStatus?.certificationDeadlineSourceUrl ?? null };
    states.set(state, row);
  }
  for (const row of states.values()) row.standing = row.certified === row.races ? "certified" : row.open.length ? "open" : "awaiting";
  return [...states.values()].sort((a, b) => a.state.localeCompare(b.state));
}

/** Whether anything about certification has been recorded at all: a certified race, or a deadline. */
export const anyRecorded = (states: StateCertification[]) => states.some((row) => row.certified > 0 || row.deadline !== null);

/** The next deadlines, on or after `today` (YYYY-MM-DD), for states not yet certified: one line per date. */
export function nextDeadlines(states: StateCertification[], today: string, limit = 4): Array<{ date: string; states: StateCertification[] }> {
  const byDate = new Map<string, StateCertification[]>();
  for (const row of states) {
    if (row.standing === "certified" || !row.deadline || row.deadline.date < today) continue;
    byDate.set(row.deadline.date, [...(byDate.get(row.deadline.date) ?? []), row]);
  }
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).slice(0, limit).map(([date, rows]) => ({ date, states: rows }));
}

/** States whose deadline has passed with a race not certified. Never shown as certified. */
export const overdue = (states: StateCertification[], today: string) =>
  states.filter((row) => row.standing !== "certified" && row.deadline !== null && row.deadline.date < today);

/** Today in Eastern time, as YYYY-MM-DD, which sorts as text. */
export const todayEt = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
