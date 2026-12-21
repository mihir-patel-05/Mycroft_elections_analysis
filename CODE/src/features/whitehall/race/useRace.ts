import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { houseHolders, useSeatHolders } from "@/features/election-monitor/oddsMap";
import { isRedistricted } from "@/features/election-monitor/map/redistricting";
import { SENATE_RACES_2026 } from "@/features/simulator/midterms/races2026";
import { raceDistrict, raceState, STATE_NAMES } from "@/features/war-room/raceCodes";
import { boardOf, useLiveResults } from "@/features/war-room/results/useLiveResults";
import type { Holder } from "./words";

/** What a race code says about the race, before any data. */
export function aboutRace(code: string) {
  const state = raceState(code);
  const district = raceDistrict(code);
  const house = district !== null;
  const senate = house ? null : SENATE_RACES_2026[state] ?? null;
  return { state, stateName: STATE_NAMES[state] ?? state, district, house, senate, special: Boolean(senate?.special), redrawn: house && isRedistricted(state) };
}

const ordinal = (value: number) => {
  const tens = value % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][value % 10] ?? "th";
  return `${value}${suffix}`;
};

/** "U.S. House · New Hampshire's 1st district · 2026 general election". */
export function raceWords(code: string) {
  const { stateName, district, special } = aboutRace(code);
  const place = district === null ? stateName : `${stateName}'s ${district === "00" ? "at-large" : ordinal(Number(district))} district`;
  return `${district === null ? "U.S. Senate" : "U.S. House"} · ${place} · 2026 ${special ? "special" : "general"} election`;
}

/** The race from the live results the shell already reads, so the head draws at once. */
export function useLiveRace(code: string) {
  const state = useLiveResults();
  const client = useQueryClient();
  const board = boardOf(state);
  return { state, race: board?.races.get(code), board, retry: () => void client.refetchQueries({ queryKey: ["war-room", "live-results"] }) };
}

/**
 * Who held the seat going in. A redrawn district isn't the seat its holder won, so it has no holder: the head then
 * says "win", never "hold" or "gain".
 */
export function useHolder(code: string): Holder | null {
  const { house, senate, redrawn } = aboutRace(code);
  const file = useSeatHolders(house && !redrawn);
  const holders = useMemo(() => (file.data ? houseHolders(file.data) : null), [file.data]);
  if (!house) return senate ? { party: senate.holder, name: senate.incumbent } : null;
  return redrawn ? null : holders?.get(code) ?? null;
}
