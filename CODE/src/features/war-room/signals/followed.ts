import type { KalshiMarket, KalshiScope } from "@/features/election-monitor/useKalshiLive";

/** Outcomes listed per market before "and N more". */
export const FOLLOWED_TOP = 3;

export interface FollowedRace {
  race: string;
  scope: KalshiScope;
  /** Kalshi's title for the event, e.g. "2028 U.S. House winner?". */
  title: string;
  /** The highest-priced outcomes, highest first; ties by name. */
  top: Array<KalshiMarket & { pricePercent: number }>;
  /** Priced outcomes not in `top`. */
  more: number;
  /** Open contracts with no price yet. */
  unpriced: number;
  /** The newest price time among the race's contracts. */
  updatedAt: string | null;
}

// Fixed order by kind of market, then by race key, so no party or person is placed first by its price.
const SCOPE_ORDER: KalshiScope[] = [
  "NATIONAL_PRESIDENT", "NATIONAL_POPULAR_VOTE", "NATIONAL_SENATE", "NATIONAL_HOUSE", "PRESIDENTIAL_NOMINEE", "PRESIDENTIAL_MATCHUP",
  "PRESIDENTIAL_OUTCOME", "PRESIDENTIAL_PRIMARY", "STATE_PRESIDENT", "DISTRICT_PRESIDENT", "OTHER",
];
const scopeRank = (scope: KalshiScope) => {
  const rank = SCOPE_ORDER.indexOf(scope);
  return rank === -1 ? SCOPE_ORDER.length : rank;
};

/** The followed markets on the live board, one entry per race. Markets the API doesn't mark as followed are left out. */
export function followedRaces(markets: Iterable<KalshiMarket>): FollowedRace[] {
  const byRace = new Map<string, KalshiMarket[]>();
  for (const market of markets) if (market.followed) byRace.set(market.race, [...(byRace.get(market.race) ?? []), market]);
  return [...byRace.values()]
    .sort((a, b) => scopeRank(a[0].scope) - scopeRank(b[0].scope) || a[0].race.localeCompare(b[0].race))
    .map((list) => {
      const priced = list
        .filter((market): market is KalshiMarket & { pricePercent: number } => market.pricePercent !== null)
        .sort((a, b) => b.pricePercent - a.pricePercent || a.outcome.localeCompare(b.outcome));
      const times = list.map((market) => market.updatedAt).filter((at) => at && Date.parse(at) > 0).sort();
      return {
        race: list[0].race,
        scope: list[0].scope,
        title: list[0].eventTitle,
        top: priced.slice(0, FOLLOWED_TOP),
        more: Math.max(0, priced.length - FOLLOWED_TOP),
        unpriced: list.length - priced.length,
        updatedAt: times.at(-1) ?? null,
      };
    });
}

export interface FollowedGroup { label: string; races: FollowedRace[] }

const PLACES: KalshiScope[] = ["STATE_PRESIDENT", "DISTRICT_PRESIDENT"];
/** The panel lists national markets first; the long lists by primary and by place open on request. Empty groups are left out. */
export function followedGroups(races: FollowedRace[]): FollowedGroup[] {
  const primary = (race: FollowedRace) => race.scope === "PRESIDENTIAL_PRIMARY";
  const place = (race: FollowedRace) => PLACES.includes(race.scope);
  return [
    { label: "National", races: races.filter((race) => !primary(race) && !place(race)) },
    { label: "Primaries and caucuses", races: races.filter(primary) },
    { label: "President by state and district", races: races.filter(place) },
  ].filter((group) => group.races.length > 0);
}
