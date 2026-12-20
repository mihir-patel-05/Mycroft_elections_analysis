import type { ElectionId, ElectionInfo, Geography, Office } from "../api/types";

/** Which two elections can be compared, at which level, and why not. */

export const GEOGRAPHIES: Geography[] = ["state", "district", "county"];
export const GEOGRAPHY_LABELS: Record<Geography, string> = { state: "States", district: "House districts", county: "Counties" };
/** "67 counties", "1 county". */
export const placesText = (geography: Geography, count: number) => {
  const words = { state: ["state", "states"], district: ["House district", "House districts"], county: ["county", "counties"] }[geography];
  return `${count.toLocaleString("en-US")} ${words[count === 1 ? 0 : 1]}`;
};
export const OFFICE_LABELS: Record<Office, string> = { president: "President", senate: "U.S. Senate", house: "U.S. House" };

export interface Comparison { from: ElectionId; to: ElectionId; geo: Geography }
export const PRESETS: Array<Comparison & { label: string }> = [
  { label: "President, 2020 to 2024, by county", from: "2020-president", to: "2024-president", geo: "county" },
  { label: "House, 2024 to 2026, by district", from: "2024-house", to: "2026-house", geo: "district" },
  { label: "2024 President to 2026 House, by county", from: "2024-president", to: "2026-house", geo: "county" },
];

const shared = (from: ElectionInfo, to: ElectionInfo) => GEOGRAPHIES.filter((geo) => from.geographies.includes(geo) && to.geographies.includes(geo));

/** Counties say the most, then districts, then states. */
export const bestGeography = (from: ElectionInfo, to: ElectionInfo): Geography | null => shared(from, to).pop() ?? null;

/** The first preset we hold both elections for, otherwise the newest two elections for one office. */
export function defaultComparison(elections: ElectionInfo[]): Comparison | null {
  const held = (id: ElectionId) => elections.find((election) => election.id === id);
  for (const { from, to, geo } of PRESETS) {
    const pair = [held(from), held(to)];
    if (pair[0] && pair[1] && shared(pair[0], pair[1]).includes(geo)) return { from, to, geo };
  }
  const newest = [...elections].sort((a, b) => b.year - a.year);
  for (const to of newest) {
    const from = newest.find((election) => election.office === to.office && election.year < to.year);
    const geo = from && bestGeography(from, to);
    if (from && geo) return { from: from.id, to: to.id, geo };
  }
  return null;
}

/** `fixable` means putting the two in date order solves it. */
export interface PairProblem { text: string; fixable: boolean }
export function pairProblem(from: ElectionInfo, to: ElectionInfo): PairProblem | null {
  if (from.id === to.id) return { text: `Both are ${from.label}. Pick two different elections to see a change.`, fixable: false };
  if (from.year > to.year) {
    return { text: `${from.label} came after ${to.label}. Swing is always the later election minus the earlier one.`, fixable: true };
  }
  return null;
}

export interface GeographyChoice { geography: Geography; available: boolean; reason: string | null }
const LEVEL: Record<Geography, string> = { state: "results by state", district: "results by House district", county: "results by county" };
export function geographyChoices(from: ElectionInfo, to: ElectionInfo): GeographyChoice[] {
  return GEOGRAPHIES.map((geography) => {
    const without = [from, to].filter((election) => !election.geographies.includes(geography)).map((election) => election.label);
    const names = [...new Set(without)];
    return {
      geography,
      available: names.length === 0,
      reason: names.length ? `We hold no ${LEVEL[geography]} for ${names.join(" or ")}.` : null,
    };
  });
}

/** The picker's options: by office, newest first. */
export function electionGroups(elections: ElectionInfo[]) {
  return (["president", "senate", "house"] as Office[])
    .map((office) => ({ office, elections: elections.filter((election) => election.office === office).sort((a, b) => b.year - a.year) }))
    .filter((group) => group.elections.length > 0);
}
