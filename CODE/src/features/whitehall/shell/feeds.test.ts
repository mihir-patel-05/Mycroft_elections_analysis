import { describe, expect, it } from "vitest";
import type { LiveBoard, LiveRace } from "@/features/war-room/results/liveResults";
import type { LiveResultsState } from "@/features/war-room/results/useLiveResults";
import { callsFeed, certification, certificationFeed, pollsFeed, pricesFeed, resultsFeed, testDataNote } from "./feeds";

const race = (code: string, over: Partial<LiveRace> = {}) => ({ code, winner: null, calls: [], finalStatus: null, ...over }) as unknown as LiveRace;
const ready = (races: LiveRace[], over: Partial<LiveBoard> = {}, delayed = false): LiveResultsState => ({
  kind: "ready", delayed, fetchedAt: 0,
  board: {
    races: new Map(races.map((item) => [item.code, item])), waiting: 0, attribution: "", freshness: "FRESH", updatedAt: "2026-11-28T12:07:00Z", isTestData: false, isMock: false,
    source: { name: "civicAPI", health: "HEALTHY", lastSuccessfulAt: "2026-12-20T18:32:00Z" },
    ...over,
  } as LiveBoard,
});
// Unopposed, as FL-10 is: its final status never says "certified".
const certified = { certified: true, finalStatus: { status: "UNOPPOSED", label: "Unopposed", lastChangedAt: "" } } as Partial<LiveRace>;

describe("the status line", () => {
  it("says when results last changed, and when a late source was last checked", () => {
    expect(resultsFeed(ready([]))).toEqual({ name: "Results", text: "civicAPI, last changed Nov 28, 7:07 AM ET", fresh: true });
    expect(resultsFeed(ready([], { freshness: "STALE" }))).toEqual({ name: "Results", text: "civicAPI, last changed Nov 28, 7:07 AM ET, last checked Dec 20, 1:32 PM ET", fresh: false });
  });

  it("words loading, failed, switched off and not connected differently", () => {
    const kinds: LiveResultsState[] = [{ kind: "loading" }, { kind: "unavailable" }, { kind: "switched-off" }, { kind: "not-connected" }];
    expect(new Set(kinds.map((state) => resultsFeed(state).text)).size).toBe(4);
    expect(kinds.every((state) => !resultsFeed(state).fresh)).toBe(true);
  });

  it("counts called races and gives the latest call", () => {
    const call = (calledAt: string) => ({ winner: { id: "x" }, calls: [{ kind: "WINNER", calledAt }] }) as unknown as Partial<LiveRace>;
    expect(callsFeed(ready([race("PA-07", call("2026-11-04T03:00:00Z")), race("NC-SEN", call("2026-11-24T19:05:00Z")), race("GA-SEN")])).text)
      .toBe("2 of 470 races, latest Nov 24, 2:05 PM ET");
    expect(callsFeed(ready([race("GA-SEN")])).text).toBe("none yet");
  });

  it("always labels prices, and dates old ones", () => {
    expect(pricesFeed("live", 1)).toEqual({ name: "Market prices", text: "Kalshi, live (not forecasts)", fresh: true });
    expect(pricesFeed("offline", Date.parse("2026-12-20T18:00:00Z")).text).toBe("Kalshi, offline, from Dec 20, 1:00 PM ET (not forecasts)");
  });

  it("says why there are no polls", () => {
    expect(pollsFeed({ on: false, fetchedAt: null, failed: false }).text).toBe("not connected");
    expect(pollsFeed({ on: true, fetchedAt: null, failed: true }).text).toBe("could not be loaded");
    expect(pollsFeed({ on: true, fetchedAt: "2026-12-20T18:00:00Z", failed: false })).toEqual({ name: "Polls", text: "VoteHub, read Dec 20, 1:00 PM ET", fresh: true });
  });
});

describe("certification", () => {
  it("counts certified races out of all 470", () => {
    const state = ready([race("PA-07", certified), race("GA-SEN")]);
    expect(certification(state)).toBe("1 of 470 certified");
    expect(certificationFeed(state).fresh).toBe(true);
  });

  it("never reads an empty record as zero certified", () => {
    expect(certification(ready([race("GA-SEN")]))).toBe("No certifications recorded");
    expect(certificationFeed(ready([race("GA-SEN")])).text).toBe("none recorded");
    expect(certification({ kind: "unavailable" })).toBe("Certification could not be loaded");
  });
});

describe("testDataNote", () => {
  it("speaks only when the API says the data is made up", () => {
    expect(testDataNote(ready([]))).toBeNull();
    expect(testDataNote({ kind: "loading" })).toBeNull();
    expect(testDataNote(ready([], { isMock: true }))).toContain("Made-up");
    expect(testDataNote(ready([], { isTestData: true }))).toContain("Rehearsal");
  });
});
