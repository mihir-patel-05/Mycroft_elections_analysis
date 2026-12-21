import { parseRace, raceLabel, STATE_NAMES } from "@/features/war-room/raceCodes";
import { stateFipsToPostal } from "@/features/election-monitor/map/fips";
import { HOUSE_DISTRICT_CODES, SENATE_RACE_CODES } from "@/features/simulator/midterms/races2026";
import { placePath, racePath } from "../paths";
import { viewOf, type Tab } from "./tabs";

export interface Found {
  /** What it is, in a word: "Senate race", "County", "Screen", "2028 screen". */
  kind: string;
  label: string;
  to: string;
}

const MAX = 8;
const normal = (text: string) => text.trim().toLowerCase().replace(/[\s-]+/g, " ");

const isSenate = (code: string) => code.endsWith("-SEN");
/** "NC-SEN · North Carolina", "PA-07 · Pennsylvania". */
const raceName = (code: string) => `${raceLabel(code)} · ${STATE_NAMES[code.slice(0, 2)]}`;
const raceFound = (code: string): Found => ({ kind: isSenate(code) ? "Senate race" : "House race", label: raceName(code), to: racePath(code) });

/**
 * What the find box offers for `text`, best first: a race typed as a code ("pa-07", "NC Senate"), then states, screens,
 * races and districts, then counties when their names have loaded. An exact race code also offers its district as a place.
 */
export function find(text: string, tabs: readonly Tab[], counties: ReadonlyMap<string, string> | null): Found[] {
  const term = normal(text);
  if (!term) return [];
  const found: Found[] = [];
  const add = (item: Found) => { if (!found.some((other) => other.to === item.to)) found.push(item); };

  const states = Object.entries(STATE_NAMES).filter(([code, name]) => code.toLowerCase() === term || name.toLowerCase().startsWith(term));
  // "Ohio" names the state first, then its Senate race; "pa-07" names one race.
  const parsed = parseRace(text);
  if (!states.length && "code" in parsed && parsed.code) {
    add(raceFound(parsed.code));
    if (!isSenate(parsed.code)) add({ kind: "District", label: raceName(parsed.code), to: placePath(parsed.code) });
  }
  for (const [code, name] of states) {
    add({ kind: "State", label: name, to: placePath(code) });
    if (SENATE_RACE_CODES.includes(code)) add(raceFound(`${code}-SEN`));
  }
  // " result" is in " the result": a screen is found by the start of any of its words.
  // Both views have an "Election night", so a 2028 screen says so, and "2028" finds them all.
  for (const tab of tabs) {
    const in2028 = viewOf(tab.to) === "2028";
    const name = in2028 && !tab.label.startsWith("2028") ? `2028 ${tab.label}` : tab.label;
    if (` ${normal(name)}`.includes(` ${term}`)) add({ kind: in2028 ? "2028 screen" : "Screen", label: tab.label, to: tab.to });
  }
  for (const code of [...SENATE_RACE_CODES.map((item) => `${item}-SEN`), ...HOUSE_DISTRICT_CODES]) {
    if (found.length >= MAX) break;
    if (normal(code).startsWith(term)) add(raceFound(code));
  }
  if (counties && term.length >= 3) {
    for (const [fips, name] of counties) {
      if (found.length >= MAX) break;
      if (name.toLowerCase().startsWith(term)) add({ kind: "County", label: `${name}, ${stateFipsToPostal[fips.slice(0, 2)]}`, to: placePath(fips) });
    }
  }
  return found.slice(0, MAX);
}
