import { describe, expect, it } from "vitest";
import type { LiveCandidate, LiveRace } from "@/features/war-room/results/liveResults";
import type { MapMoment } from "./types";
import { readLive, readMoment, readPrices, storedPrices } from "./races";

const candidate = (id: string, party: string | null, votes: number, pct: number): LiveCandidate =>
  ({ id, candidacyId: id, name: `Candidate ${id}`, party, partyName: null, votes, pct, isIncumbent: false, isWriteIn: false, fecId: null, call: null });
function race(candidates: LiveCandidate[], more: Partial<LiveRace> = {}): LiveRace {
  const [first, second] = candidates;
  return {
    code: "MI-SEN", contestId: "x", office: "US_SENATE", title: "", candidates, totalVotes: candidates.reduce((sum, item) => sum + item.votes, 0),
    pctCounted: null, pctKind: null, status: "IN_PROGRESS", updatedAt: "2026-11-04T02:00:00Z", calls: [], winner: null,
    marginPts: first?.votes ? first.pct - (second?.pct ?? 0) : null, isTestData: false, finalStatus: null, certified: false, meta: {} as LiveRace["meta"], ...more,
  };
}
const status = (kind: string) => ({ finalStatus: { status: kind, label: kind, lastChangedAt: null } as unknown as LiveRace["finalStatus"] });

describe("a race from the results feed", () => {
  const d = candidate("a", "D", 60, 60), r = candidate("b", "R", 40, 40);

  it("is leading until the source calls it", () => {
    expect(readLive(race([d, r]))).toMatchObject({ stage: "leading", party: "D", runnerUp: "R", lead: 20 });
    expect(readLive(race([d, r], { winner: d }))).toMatchObject({ stage: "called", party: "D", lead: 20 });
  });

  it("names no leader in a tie, whatever the ballot order", () => {
    expect(readLive(race([candidate("a", "D", 50, 50), candidate("b", "R", 50, 50)]))).toMatchObject({ stage: "tied", party: null });
  });

  it("tells polls open from polls closed with nothing counted", () => {
    const empty = race([candidate("a", "D", 0, 0), candidate("b", "R", 0, 0)]);
    // Michigan's last polls close at 9 PM Eastern.
    expect(readLive(empty, Date.parse("2026-11-04T01:30:00Z")).stage).toBe("open");
    expect(readLive(empty, Date.parse("2026-11-04T02:30:00Z")).stage).toBe("waiting");
  });

  it("never shows zero votes for an unopposed race the state doesn't print", () => {
    const only = candidate("a", "D", 0, 0);
    const reading = readLive(race([only], { winner: only, ...status("UNOPPOSED") }));
    expect(reading).toMatchObject({ stage: "called", party: "D", note: "unopposed" });
    expect(reading.lines.join(" ")).not.toMatch(/0 votes|0\.0%/);
  });

  it("marks a runoff, and a race the source does not have", () => {
    expect(readLive(race([d, r], status("RUNOFF")))).toMatchObject({ stage: "leading", note: "runoff" });
    expect(readLive(undefined).stage).toBe("missing");
  });
});

describe("a race at a moment of the replay", () => {
  const entry = { leader: "R", called: null, votes: 1000, shareCounted: 41, margin: -2.5, pollsClosed: true, unopposed: false, asOf: 1 } satisfies Parameters<typeof readMoment>[0];
  type Entry = NonNullable<ReturnType<MapMoment["results"]["get"]>>;
  const at = (more: Partial<Entry>) => readMoment({ ...entry, ...more });

  it("reads each stage", () => {
    expect(at({})).toMatchObject({ stage: "leading", party: "R", lead: 2.5, lines: ["1,000 votes · 41% of the final count"] });
    expect(at({ called: "R" })).toMatchObject({ stage: "called", party: "R" });
    expect(at({ leader: null, margin: 0 })).toMatchObject({ stage: "tied", party: null });
    expect(at({ votes: 0, leader: null, margin: null })).toMatchObject({ stage: "waiting", party: null });
    expect(at({ votes: 0, leader: null, margin: null, pollsClosed: false }).stage).toBe("open");
    expect(readMoment(undefined).stage).toBe("missing");
  });

  it("gives no lead when the margin is not between the leader and the other party", () => {
    expect(at({ leader: "O" }).lead).toBeNull();
  });
});

describe("prices", () => {
  it("names a leader only when the prices do", () => {
    expect(readPrices(0.72, 0.29, 5)).toMatchObject({ party: "D", price: 0.72, tied: false });
    expect(readPrices(0.5, 0.5, 5)).toMatchObject({ party: null, tied: true });
    expect(readPrices(null, 0.2, 5)).toMatchObject({ party: null, tied: false });
    expect(readPrices(null, 0.8, 5)).toMatchObject({ party: "R" });
    expect(readPrices(null, null, 5)).toBeNull();
  });

  it("takes each race's last price before the cut-off, skipping hours with none", () => {
    const data = { available: true as const, venue: "Kalshi" as const, priceType: "Last traded price", contests: [
      { code: "MI-SEN", points: [[10, 0.6, 0.4], [20, null, null], [30, 0.1, 0.9]] as Array<[number, number | null, number | null]> },
      { code: "OH-SEN", points: [[30, 0.5, 0.6]] as Array<[number, number | null, number | null]> },
    ] };
    const prices = storedPrices(data, 25);
    expect(prices.get("MI-SEN")).toMatchObject({ party: "D", price: 0.6, at: 10 });
    expect(prices.has("OH-SEN")).toBe(false);
  });
});
