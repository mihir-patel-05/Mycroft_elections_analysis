import { HOUSE_CODES, SENATE_CODES, type LiveBoard, type LiveRace } from "@/features/war-room/results/liveResults";
import { raceLabel } from "@/features/war-room/raceCodes";
import type { Party } from "../api/types";
import { DASH, margin, points } from "../format";
import type { ChipKind } from "../ui/parts";
import { toParty } from "../map/races";
import { awaitingRunoff, seatWinner } from "./seats";

/** Where each of the 470 races stands. Every race is in exactly one group, so the groups add up to 470. */

export const RACE_CODES: readonly string[] = [...SENATE_CODES, ...HOUSE_CODES];

export type CountGroup = "certified" | "stable" | "counting" | "disputed" | "runoff" | "unopposed" | "missing";

export const GROUPS: Array<{ id: CountGroup; label: string; chip: ChipKind; why: string }> = [
  { id: "certified", label: "Certified", chip: "solid", why: "The state has certified the count." },
  { id: "stable", label: "Unchanged", chip: "outline", why: "Counting has stopped and nothing has moved. Not certified yet." },
  { id: "counting", label: "Still counting", chip: "hatch", why: "Ballots or a ranked-choice count are outstanding." },
  { id: "disputed", label: "Recount or contested", chip: "hatch", why: "A recount or a legal contest is under way." },
  { id: "runoff", label: "Runoff", chip: "dash", why: "The top two go on to a runoff. Nobody has won the seat yet." },
  { id: "unopposed", label: "Unopposed", chip: "plain", why: "One candidate on the ballot. Some states print no votes." },
  { id: "missing", label: "Not reported", chip: "dash", why: "The results source does not list the race." },
];

/**
 * Certified is the race's own certification, never `finalStatus.status`: a certified unopposed race still says
 * UNOPPOSED there. With no `finalStatus` the source has not said counting stopped, so the race is still counting.
 */
export function groupOf(race: LiveRace | undefined): CountGroup {
  if (!race) return "missing";
  if (race.certified) return "certified";
  switch (race.finalStatus?.status) {
    case "STABLE": return "stable";
    case "RECOUNT": case "CONTESTED": return "disputed";
    case "RUNOFF": return awaitingRunoff(race) ? "runoff" : "stable";
    case "UNOPPOSED": return "unopposed";
    default: return "counting";
  }
}

export interface CountStatus {
  counts: Record<CountGroup, number>;
  total: number;
  /** Ranked-choice counts, which sit under "Still counting". */
  rankedChoice: number;
}

export function countStatus(board: LiveBoard): CountStatus {
  const counts = Object.fromEntries(GROUPS.map(({ id }) => [id, 0])) as Record<CountGroup, number>;
  let rankedChoice = 0;
  for (const code of RACE_CODES) {
    const race = board.races.get(code);
    const group = groupOf(race);
    counts[group]++;
    if (group === "counting" && race?.finalStatus?.status === "RANKED_CHOICE") rankedChoice++;
  }
  return { counts, total: RACE_CODES.length, rankedChoice };
}

export interface OpenRace {
  code: string;
  label: string;
  group: CountGroup;
  /** "Called Nov 10", "No call", "To a runoff". */
  call: string;
  leader: { party: Party; name: string } | null;
  /** "D+0.3" between a Democrat and a Republican; otherwise the points between the top two. */
  margin: string;
  outstanding: string;
  /** ISO time of the last change, or null when unknown. */
  changed: string | null;
  sourceUrl: string | null;
}

const ORDER: CountGroup[] = ["counting", "disputed", "runoff", "stable", "certified", "unopposed", "missing"];
const dayEt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

/** The gap between the top two, signed D minus R only when they are a Democrat and a Republican. */
export function leadText(race: LiveRace): string {
  const [first, second] = race.candidates;
  if (!first || !second || race.totalVotes === 0) return DASH;
  const parties = new Set([toParty(first.party), toParty(second.party)]);
  const gap = first.pct - second.pct;
  if (parties.has("D") && parties.has("R")) return margin(toParty(first.party) === "D" ? gap : -gap);
  return gap === 0 ? "Tie" : `${points(gap)} pts`;
}

/** Races not settled: still counting, without a call, in a recount or contest, or waiting for a runoff. */
export function isOpen(race: LiveRace | undefined): boolean {
  if (!race) return true;
  const group = groupOf(race);
  if (group === "counting" || group === "disputed" || group === "runoff") return true;
  if (group === "unopposed") return false;
  return !seatWinner(race);
}

export function openRaces(board: LiveBoard): OpenRace[] {
  const rows = RACE_CODES.filter((code) => isOpen(board.races.get(code))).map((code): OpenRace => {
    const race = board.races.get(code);
    if (!race) return { code, label: raceLabel(code), group: "missing", call: "No call", leader: null, margin: DASH, outstanding: "No result from the source", changed: null, sourceUrl: null };
    const winner = seatWinner(race);
    const first = race.candidates[0];
    const leader = winner ?? (first && first.votes > 0 && first.votes !== race.candidates[1]?.votes ? first : null);
    const call = race.winner ? race.calls.find((item) => item.candidateId === race.winner!.id) : undefined;
    return {
      code, label: raceLabel(code), group: groupOf(race),
      call: call ? `Called ${dayEt.format(new Date(call.calledAt))}` : awaitingRunoff(race) ? "To a runoff" : winner ? "Runoff decided" : "No call",
      leader: leader ? { party: toParty(leader.party), name: leader.name } : null,
      margin: leadText(race),
      outstanding: race.finalStatus?.label ?? "No status from the source yet",
      // The count's last change, or a recount, contest or certification recorded after it.
      changed: [race.finalStatus?.lastChangedAt ?? race.updatedAt, race.finalStatus?.effectiveAt ?? ""].sort().pop()!,
      sourceUrl: race.finalStatus?.sourceUrl ?? null,
    };
  });
  // A certified first round whose runoff is still to come sorts with the runoffs.
  const rank = (row: OpenRace) => ORDER.indexOf(row.call === "To a runoff" ? "runoff" : row.group);
  return rows.sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code));
}
