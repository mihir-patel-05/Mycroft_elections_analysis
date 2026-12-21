import { describe, expect, it } from "vitest";
import type { KalshiMarket } from "@/features/election-monitor/useKalshiLive";
import { followedRaces } from "./followed";

const market = (race: string, scope: KalshiMarket["scope"], outcome: string, pricePercent: number | null, extra: Partial<KalshiMarket> = {}): KalshiMarket => ({
  ticker: `${race}-${outcome}`, eventTicker: race, eventTitle: `${race} winner?`, scope, race, stateCode: null, district: null,
  outcome, party: null, url: `https://kalshi.com/markets_by_ticker/${race}-${outcome}`.toLowerCase(), pricePercent,
  priceType: pricePercent === null ? null : "MIDPOINT", updatedAt: "2026-12-21T15:00:00.000Z", followed: true, ...extra,
});

describe("followedRaces", () => {
  it("lists only followed markets, in a fixed order by kind, with each race's highest prices first", () => {
    const races = followedRaces([
      market("US-HOUSE", "NATIONAL_HOUSE", "Democratic Party", null, { followed: false }),
      market("TX-PRES-2028", "STATE_PRESIDENT", "Republican Party", 55),
      market("US-SENATE-2028", "NATIONAL_SENATE", "Democratic Party", 88.5),
      market("US-PRES-PERSON-2028", "NATIONAL_PRESIDENT", "A", 5),
      market("US-PRES-PERSON-2028", "NATIONAL_PRESIDENT", "B", 8.75, { updatedAt: "2026-12-21T16:00:00.000Z" }),
      market("US-PRES-PERSON-2028", "NATIONAL_PRESIDENT", "C", 5),
      market("US-PRES-PERSON-2028", "NATIONAL_PRESIDENT", "D", 1),
      market("US-PRES-PERSON-2028", "NATIONAL_PRESIDENT", "E", null),
      market("US-PRES-2028", "NATIONAL_PRESIDENT", "Republican Party", 31.5),
      market("US-PRES-2028", "NATIONAL_PRESIDENT", "Democratic Party", 68.5),
    ]);
    expect(races.map((race) => race.race)).toEqual(["US-PRES-2028", "US-PRES-PERSON-2028", "US-SENATE-2028", "TX-PRES-2028"]);
    const people = races[1];
    expect(people.top.map((item) => [item.outcome, item.pricePercent])).toEqual([["B", 8.75], ["A", 5], ["C", 5]]);
    expect([people.more, people.unpriced, people.updatedAt]).toEqual([1, 1, "2026-12-21T16:00:00.000Z"]);
  });

  it("is empty when the API follows nothing, or is too old to say", () => {
    expect(followedRaces([market("US-HOUSE", "NATIONAL_HOUSE", "Democratic Party", 50, { followed: undefined })])).toEqual([]);
  });

  it("keeps an unpriced race, with no time when nothing has been priced", () => {
    const [race] = followedRaces([market("US-POPVOTE-2028", "NATIONAL_POPULAR_VOTE", "Democratic Party", null, { updatedAt: new Date(0).toISOString() })]);
    expect([race.top.length, race.unpriced, race.updatedAt]).toEqual([0, 1, null]);
  });
});
