import type { CSSProperties } from "react";
import type { Side } from "@/features/simulator/model";
import { personName, type PresidentYear } from "@/features/election-monitor/pastResults";
import type { FieldCandidate } from "../api/types";
import { PARTY_NAMES } from "../format";
import type { FillToken, PlaceStyle } from "../map/types";
import { everyoneFor, peopleFor, type Person } from "./lists";
import { isNomination, PARTY_OF, type Mode, type YourMap } from "./picks";

/** What a viewer can paint with: a name, a look, and a letter or two, so colour is never the only cue. */
export interface Brush {
  /** The pick it makes: a candidate's key, "D", "R" or "T". */
  id: string;
  label: string;
  /** Said after the name: "polled, not declared". */
  note: string | null;
  style: PlaceStyle;
  /** Shown under a state's code on the map and in the grid. */
  tag: string;
  /** A round corner for Republicans and a square one for Democrats, as party marks have. */
  round: boolean;
  /** The pick is in the link, but nobody on our list has that key. */
  unknown?: boolean;
}

/** A fill as the map draws it. The rules are in yourMap.css. */
export const look = (style: PlaceStyle, round = false) => ({
  className: `${style.pattern}${round ? " round" : ""}`,
  style: { "--fill": `var(--${style.fill})` } as CSSProperties,
});

export const STATUS_NOTE: Record<Person["status"], string> = {
  nominee: "the party's nominee", declared: "declared", exploratory: "exploring a run", withdrawn: "withdrew", polled: "polled, not declared",
  added: "added to this map",
};

/** Eight fills, then the same eight striped. The two parties' lists match step for step. */
const FILLS: Record<Side, FillToken[]> = {
  D: ["d3", "g3", "d1", "q4", "d2", "g5", "q2", "g1"],
  R: ["r3", "g3", "r1", "q4", "r2", "g5", "q2", "g1"],
};
const candidateStyle = (side: Side, index: number): PlaceStyle => ({ fill: FILLS[side][index % 8], pattern: index % 16 < 8 ? "solid" : "hatch" });

/** "JD" for Jane Doe. When two people share initials, more of the last name: "JDo" and "JDa". A number is the last resort. */
export function initials(names: string[]): string[] {
  const parts = names.map((name) => {
    const words = name.normalize("NFD").replace(/[^\p{L}\s]/gu, "").split(/\s+/).filter((word) => word && !/^(jr|sr|ii|iii|iv)$/i.test(word));
    return { first: words[0]?.[0]?.toUpperCase() ?? "?", last: words.length > 1 ? words[words.length - 1] : "" };
  });
  const short = (index: number, length: number) => parts[index].first + parts[index].last.slice(0, 1).toUpperCase() + parts[index].last.slice(1, length).toLowerCase();
  const tags = names.map((_, index) => {
    for (const length of [1, 2, 3]) {
      const tag = short(index, length);
      if (!names.some((_, other) => other !== index && short(other, length) === tag)) return tag;
    }
    return short(index, 1);
  });
  return tags.map((tag, index) => {
    const same = tags.flatMap((other, at) => (other === tag ? [at] : []));
    return same.length > 1 ? `${tag}${same.indexOf(index) + 1}` : tag;
  });
}

/** A key no one on the list has. While the list is loading, or if it failed, we can't say that much. */
const strangerNote = (known: boolean) => (known ? "not on our list" : "name not loaded");

function candidateBrushes(field: FieldCandidate[] | null, map: YourMap, side: Side, used: string[]): Brush[] {
  // The look comes from a person's place on the whole list, so nobody changes colour when someone else is taken off.
  const people = everyoneFor(map, field, side).map((person, index) => ({ ...person, style: candidateStyle(side, index) })).filter((person) => !person.removed);
  const tags = initials(people.map((person) => person.name));
  const strangers = [...new Set(used)].filter((key) => !people.some((person) => person.key === key)).sort();
  return [
    ...people.map((person, index) => ({ id: person.key, label: person.name, note: STATUS_NOTE[person.status], style: person.style, tag: tags[index], round: false })),
    ...strangers.map((key, index) => ({
      id: key, label: `${field ? "Unknown candidate" : "Candidate"} (${key})`, note: strangerNote(field !== null), style: { fill: "zero", pattern: "waiting" } as PlaceStyle,
      tag: strangers.length > 1 ? `?${index + 1}` : "?", round: false, unknown: true,
    })),
  ];
}

/** "Jane Doe", or null when no nominee is picked. */
export function nomineeName(field: FieldCandidate[] | null, map: YourMap, side: Side): string | null {
  const key = map.nominees[side];
  if (!key) return null;
  return peopleFor(map, field, side).find((person) => person.key === key)?.name ?? `${field ? "Unknown candidate" : "Candidate"} (${key})`;
}

const partyBrush = (side: Side, label: string, note: string | null): Brush => ({ id: side, label, note, style: { fill: side === "D" ? "dem" : "rep", pattern: "solid" }, tag: side, round: side === "R" });

/** Every brush a mode has, clearing aside. `field` is null until the list of candidates has loaded. */
export function brushesFor(mode: Mode, map: YourMap, field: FieldCandidate[] | null): Brush[] {
  if (isNomination(mode)) return candidateBrushes(field, map, PARTY_OF[mode], Object.values(map[mode]));
  if (mode === "senate") return (["D", "R"] as const).map((side) => partyBrush(side, side === "D" ? "Democrat wins" : "Republican wins", null));
  return [
    ...(["D", "R"] as const).map((side) => {
      const name = nomineeName(field, map, side);
      return partyBrush(side, name ?? `${PARTY_NAMES[side]} nominee`, name ? `${PARTY_NAMES[side]} nominee` : "not decided");
    }),
    { id: "T", label: "Toss-up", note: "too close for you to call", style: { fill: "zero", pattern: "waiting" }, tag: "T", round: false },
  ];
}

/** The brushes of a map that is a past result: the parties' real candidates then, never anyone from this map's address. */
export const brushesOfResult = (brushes: Brush[], candidates: PresidentYear["candidates"]): Brush[] =>
  brushes.map((brush) => (brush.id === "D" || brush.id === "R" ? { ...brush, label: personName(candidates[brush.id]) } : brush));
