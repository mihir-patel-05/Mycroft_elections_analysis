import { DISTRICT_CODES, districtState, ELECTORAL_VOTES, statewideVotes } from "@/features/simulator/electoralVotes";
import type { Outcome, Side } from "@/features/simulator/model";
import { stateName } from "../map/places";
import { SENATE_SEATS_2028 } from "../seats2028";

/** What a viewer has filled in on their 2028 map (F-99). Pure: the address, the counts and the screen all read this. */

export type Mode = "dem" | "rep" | "president" | "senate";
export const MODES: Mode[] = ["dem", "rep", "president", "senate"];
export type NominationMode = "dem" | "rep";
export const isNomination = (mode: Mode): mode is NominationMode => mode === "dem" || mode === "rep";
export const PARTY_OF: Record<NominationMode, Side> = { dem: "D", rep: "R" };

/** Unit code → pick. A pick is a candidate's key, a party, or "T" for a toss-up. A unit left out is not filled in. */
export type Picks = Record<string, string>;
export interface YourMap {
  dem: Picks;
  rep: Picks;
  president: Record<string, Outcome>;
  senate: Record<string, Side>;
  /** Candidate keys; null is "not decided". */
  nominees: Record<Side, string | null>;
  /** Changes to each party's list of candidates: names added, in the order they were, and the keys of people taken off. */
  lists: Record<Side, ListChanges>;
}
export interface ListChanges { added: string[]; removed: string[] }
export const EMPTY_MAP: YourMap = { dem: {}, rep: {}, president: {}, senate: {}, nominees: { D: null, R: null }, lists: { D: { added: [], removed: [] }, R: { added: [], removed: [] } } };

const byName = (a: string, b: string) => unitName(a).localeCompare(unitName(b));
/** "Ohio", "Maine's 2nd district". */
export function unitName(unit: string) {
  if (!isDistrict(unit)) return stateName(unit);
  return `${stateName(districtState(unit))}'s ${["1st", "2nd", "3rd"][Number(unit.slice(3)) - 1]} district`;
}
export const isDistrict = (unit: string) => unit.length > 2;

const STATES = Object.keys(ELECTORAL_VOTES).sort(byName);
/** Where each mode asks for a pick, in the order shown: Maine's and Nebraska's districts come after their state. */
export const UNITS: Record<Mode, string[]> = {
  dem: STATES,
  rep: STATES,
  president: STATES.flatMap((state) => [state, ...DISTRICT_CODES.filter((district) => districtState(district) === state)]),
  senate: Object.keys(SENATE_SEATS_2028).sort(byName),
};
export const isUnit = (mode: Mode, unit: string) => UNITS[mode].includes(unit);

/** Electoral votes a unit decides. Maine's and Nebraska's are split between the state and its districts. */
export const unitVotes = (unit: string) => (isDistrict(unit) ? 1 : statewideVotes(unit));

/** A district not called on its own goes the way its state does. */
export const callOf = (picks: Record<string, Outcome>, unit: string): Outcome | undefined =>
  picks[unit] ?? (isDistrict(unit) ? picks[districtState(unit)] : undefined);

/** One stroke of the brush: null is the eraser, and painting a unit with what it already has clears it. */
export function paint(map: YourMap, mode: Mode, unit: string, brush: string | null): YourMap {
  if (!isUnit(mode, unit)) return map;
  const { [unit]: before, ...rest } = map[mode] as Picks;
  return { ...map, [mode]: brush === null || brush === before ? rest : { ...rest, [unit]: brush } };
}
/** Clears the picks of one mode. The lists of candidates stay as the viewer made them. */
export const clearMode = (map: YourMap, mode: Mode): YourMap => ({ ...map, [mode]: {} });
