import { DISTRICT_CODES, TOTAL_ELECTORAL_VOTES, VOTES_TO_WIN, DISTRICT_BASELINES } from "@/features/simulator/electoralVotes";
import { SENATE_SEATS, SENATE_TO_CONTROL } from "@/features/simulator/midterms/races2026";
import { EMPTY_SCENARIO, simulate, type Outcome, type Side } from "@/features/simulator/model";
import type { PresidentYear } from "@/features/election-monitor/pastResults";
import { PARTY_NAMES, PARTY_PLURALS } from "../format";
import { SENATE_NOT_UP_2028 } from "../seats2028";
import { mapText } from "./address";
import { callOf, UNITS, unitVotes, type Picks, type YourMap } from "./picks";

/** Adding up a viewer's picks, and saying what they come to. Neither party is ever the default. */

/* ---- president ---- */

/** Electoral votes by party, toss-ups, and those not called at all. They always add up to 538. */
export interface ElectoralCount { D: number; R: number; T: number; open: number }
export function countElectoral(picks: Record<string, Outcome>): ElectoralCount {
  const count: ElectoralCount = { D: 0, R: 0, T: 0, open: 0 };
  for (const unit of UNITS.president) count[callOf(picks, unit) ?? "open"] += unitVotes(unit);
  return count;
}
export const isTie = (count: ElectoralCount) => count.D === TOTAL_ELECTORAL_VOTES / 2 && count.R === TOTAL_ELECTORAL_VOTES / 2;
export const electoralWinner = (count: ElectoralCount): Side | null => (count.D >= VOTES_TO_WIN ? "D" : count.R >= VOTES_TO_WIN ? "R" : null);

/** `names` are the nominees picked, or null for one not decided. */
export function electoralVerdict(count: ElectoralCount, names: Record<Side, string | null>): string {
  const winner = electoralWinner(count);
  const left = count.T + count.open;
  if (winner) {
    const loser = winner === "D" ? "R" : "D";
    return `On your map, ${names[winner] ?? `the ${PARTY_NAMES[winner]} nominee`} wins with ${count[winner]} electoral votes to ${count[loser]}${left ? `, with ${left} not decided` : ""}.`;
  }
  if (isTie(count)) return "Your map is a 269 to 269 tie. The House of Representatives would choose the president, with one vote for each state.";
  return `Nobody has ${VOTES_TO_WIN} on your map yet. ${left} electoral ${left === 1 ? "vote is a toss-up" : "votes are toss-ups"} or not called.`;
}

/** The actual 2024 result as picks. A district is set only where it went the other way from its state. */
export function picksFrom2024(data: PresidentYear): Record<string, Outcome> {
  const result = simulate({ ...EMPTY_SCENARIO, base: 2024 }, data);
  const picks: Record<string, Outcome> = Object.fromEntries(Object.values(result.states).filter((state) => state.margin !== null).map((state) => [state.code, state.winner]));
  for (const code of DISTRICT_CODES) if (DISTRICT_BASELINES[2024][code]) picks[code] = DISTRICT_BASELINES[2024][code];
  return picks;
}

/**
 * Whether the presidential map still is a past result. With a 2028 nominee picked it is a prediction, whatever the
 * states say: nobody picked here ran then.
 */
export const isResult = (map: YourMap, result: Record<string, Outcome> | null): boolean =>
  result !== null && !map.nominees.D && !map.nominees.R && mapText({ ...map, president: result }) === mapText(map);

/* ---- Senate ---- */

export interface SenateCount { D: number; R: number; called: number; open: number }
/** The whole chamber: seats not up, plus the ones called. */
export function countSenate(picks: Record<string, Side>, notUp: Record<Side, number> = SENATE_NOT_UP_2028): SenateCount {
  const won = { D: 0, R: 0 };
  for (const unit of UNITS.senate) if (picks[unit]) won[picks[unit]] += 1;
  const called = won.D + won.R;
  return { D: notUp.D + won.D, R: notUp.R + won.R, called, open: UNITS.senate.length - called };
}
/** 51 seats, or 50 with the vice president, whose party is null until the presidential map elects one. */
export function senateMajority(count: SenateCount, vicePresident: Side | null): Side | null {
  for (const side of ["D", "R"] as const) if (count[side] >= SENATE_TO_CONTROL || (count[side] === SENATE_SEATS / 2 && vicePresident === side)) return side;
  return null;
}
export function senateVerdict(count: SenateCount, vicePresident: Side | null): string {
  const majority = senateMajority(count, vicePresident);
  const level = count.D === SENATE_SEATS / 2 && count.R === SENATE_SEATS / 2;
  if (level && !majority) return "Your Senate is 50–50. The vice president breaks ties, and your presidential map has not elected one yet, so control is undecided.";
  if (!majority) return `Neither party has a majority on your map yet. ${count.open} ${count.open === 1 ? "seat is" : "seats are"} not called.`;
  const other = majority === "D" ? "R" : "D";
  if (count[majority] === SENATE_SEATS / 2) {
    return `${PARTY_PLURALS[majority]} have 50 seats and, on your presidential map, the vice president who breaks ties. That gives them control${count.open ? "" : " of a 50–50 Senate"}.`;
  }
  return `On your map, ${PARTY_PLURALS[majority]} control the Senate with ${count[majority]} seats to ${count[other]}${count.open ? `, with ${count.open} not called` : ""}.`;
}

/* ---- nominations ---- */

export interface StatesWon { key: string; states: number }
/** Everyone with a state, most first; level people keep `order`, which is alphabetical. */
export function countStates(picks: Picks, order: string[]): StatesWon[] {
  const won = new Map<string, number>();
  for (const key of Object.values(picks)) won.set(key, (won.get(key) ?? 0) + 1);
  const place = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  return [...won].map(([key, states]) => ({ key, states })).sort((a, b) => b.states - a.states || place(a.key) - place(b.key) || (a.key < b.key ? -1 : 1));
}
/** Whoever has the most states: more than one person when they are level, nobody on a blank map. */
export const leaders = (won: StatesWon[]) => won.filter((row) => row.states === won[0].states).map((row) => row.key);
