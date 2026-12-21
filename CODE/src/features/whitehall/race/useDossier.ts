import { useQuery } from "@tanstack/react-query";
import { getRaceOutsideSpending } from "@/lib/api";
import { MONITOR_CYCLE, useStateContests } from "@/features/election-monitor/realData";
import { useBoard } from "@/features/war-room/useBoard";
import { pickCandidates } from "./dossier";
import { aboutRace } from "./useRace";

/** The race's FEC filers and outside money: the candidates, money and log panes read the same answers. */
export function useCandidates(code: string) {
  const { state, district, house } = aboutRace(code);
  const contests = useStateContests(state);
  const contest = contests.data?.find((item) => (house ? item.office === "US_HOUSE" && item.district === district : item.office === "US_SENATE"));
  const office = house ? "H" : "S";
  // Same query as the monitor's outside-spending card, so the two share a cache entry.
  const spending = useQuery({
    queryKey: ["election-monitor", "outside-spending", state, office, house ? district : null, MONITOR_CYCLE],
    staleTime: 10 * 60_000,
    retry: 1,
    queryFn: () => getRaceOutsideSpending({ state, office, district, cycle: MONITOR_CYCLE }),
  });
  return { contests, contest, picked: pickCandidates(contest), spending };
}

/** This race's Kalshi markets on the live board. Empty until the board has a snapshot. */
export function useMarkets(code: string) {
  const { state, house } = aboutRace(code);
  const board = useBoard();
  const race = (house ? board.house : board.senate)?.races.get(house ? code : state);
  return { board, race, markets: race?.markets ?? [] };
}
