import type { LiveRace } from "@/features/war-room/results/liveResults";
import type { CompareRow, ElectionId } from "../api/types";

/** A county of the race, with its row in the state's comparison. */
export interface SwingRow {
  row: CompareRow;
  /** This race's votes in the county. Null when none are stored. */
  own: number | null;
  /** The county is split with another district, so its 2026 House vote is more than this race's. */
  shared: boolean;
}

/** A county's own share of a House race under this fraction of its House vote is a split county, not rounding. */
const WHOLE = 0.995;

/** The 2024 election to set 2026 beside, by county. 2024 House has no county results, so it is president for both. */
export const swingPair = (house: boolean): { from: ElectionId; to: ElectionId } => ({ from: "2024-president", to: house ? "2026-house" : "2026-senate" });

/**
 * The race's counties in the state's comparison. A Senate race covers every county. A House race covers the counties
 * where it has votes; a county split between districts is the whole county's House vote, and says so.
 */
export function raceCounties(rows: CompareRow[], counties: Array<{ fips: string; final: { total: number } }> | null, house: boolean): SwingRow[] {
  const own = new Map((counties ?? []).map((county) => [county.fips, county.final.total]));
  const kept = house ? rows.filter((row) => own.has(row.place)) : rows;
  return kept
    .map((row) => {
      const votes = own.get(row.place) ?? null;
      return { row, own: votes, shared: house && votes !== null && row.to !== null && votes < row.to.total * WHOLE };
    })
    .sort((a, b) => a.row.name.localeCompare(b.row.name));
}

/** Why this race has no swing by county, or null when it may have one. */
export function whyNoSwing(race: LiveRace | undefined, counties: unknown[] | null): string | null {
  if (race) {
    const ran = (party: string) => race.candidates.some((candidate) => candidate.party === party && !candidate.isWriteIn);
    const [d, r] = [ran("D"), ran("R")];
    if (!d || !r) {
      const missing = !d && !r ? "no Democrat or Republican" : !d ? "no Democrat" : "no Republican";
      return `Swing needs a Democrat and a Republican on the ballot, and this race had ${missing}, so a change in its margin would show who ran, not how anyone voted.`;
    }
  }
  if (counties && counties.length === 0) return "No county votes are stored for this race, so there is no swing by county.";
  return null;
}

export interface SwingCount { compared: number; toward: { D: number; R: number; none: number }; left: number }

/** How many counties moved each way. A county left out is counted, never folded into "no change". */
export function countSwing(rows: SwingRow[]): SwingCount {
  const count: SwingCount = { compared: 0, toward: { D: 0, R: 0, none: 0 }, left: 0 };
  for (const { row } of rows) {
    if (row.status !== "compared" || row.swing === null) {
      count.left++;
      continue;
    }
    count.compared++;
    const flat = Math.abs(row.swing) < 0.005;
    count.toward[flat ? "none" : row.swing > 0 ? "D" : "R"]++;
  }
  return count;
}
