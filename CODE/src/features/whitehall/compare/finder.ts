import type { Geography, PlaceId } from "../api/types";
import { HOUSE_APPORTIONMENT } from "@/features/simulator/midterms/races2026";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import { placeKind } from "../paths";
import { stateName } from "./rows";

/** Finding a state, House district or county by name or code. */

export interface PlaceEntry { id: PlaceId; kind: Geography; name: string; state: string }
export const KIND_LABELS: Record<Geography, string> = { state: "State", district: "House district", county: "County" };

export const STATE_CODES = [...Object.keys(STATE_NAMES), "DC"].sort((a, b) => stateName(a).localeCompare(stateName(b)));

/** "PA-01" to "PA-17", or "AK-00" for a state with one seat. DC has no voting seat. */
export const districtIds = (state: string): PlaceId[] => {
  const seats = HOUSE_APPORTIONMENT[state] ?? 0;
  return seats === 1 ? [`${state}-00`] : Array.from({ length: seats }, (_, index) => `${state}-${String(index + 1).padStart(2, "0")}`);
};
const districtName = (id: PlaceId) => `${stateName(id.slice(0, 2))} ${id.endsWith("-00") ? "at-large district" : `district ${Number(id.slice(3))}`}`;

export const STATES_AND_DISTRICTS: PlaceEntry[] = [
  ...STATE_CODES.map((state) => ({ id: state, kind: "state" as const, name: stateName(state), state })),
  ...STATE_CODES.flatMap((state) => districtIds(state).map((id) => ({ id, kind: "district" as const, name: districtName(id), state }))),
];

/** What someone typed in the address: "pa-7" is PA-07 and "ak-al" is AK-00. Null when it can't name a place. */
export function placeIdFrom(text: string): PlaceId | null {
  const id = text.trim().toUpperCase().replace(/^([A-Z]{2})-(\d)$/, "$1-0$2").replace(/^([A-Z]{2})-AL$/, "$1-00");
  return placeKind(id) ? id : null;
}

const split = (text: string) => text.toLowerCase().split(/[\s,.-]+/).filter(Boolean);

/** Each word typed must start a word of the place. Names that open with the text come first, then whole-word matches, then states, districts and counties. */
export function findPlaces(entries: PlaceEntry[], text: string): PlaceEntry[] {
  const typed = split(text).map((word) => (/^\d$/.test(word) ? word : word.replace(/^0(\d)$/, "$1")));
  if (!typed.length) return [];
  const opening = text.trim().toLowerCase();
  const found: Array<{ entry: PlaceEntry; loose: number }> = [];
  for (const entry of entries) {
    const words = split(`${entry.name} ${stateName(entry.state)} ${entry.state} ${entry.kind === "county" ? entry.id : ""}`);
    if (!typed.every((word) => words.some((candidate) => candidate.startsWith(word)))) continue;
    found.push({ entry, loose: entry.name.toLowerCase().startsWith(opening) ? -1 : typed.filter((word) => !words.includes(word)).length });
  }
  const order: Geography[] = ["state", "district", "county"];
  return found
    .sort((a, b) => a.loose - b.loose || order.indexOf(a.entry.kind) - order.indexOf(b.entry.kind))
    .map(({ entry }) => entry);
}
