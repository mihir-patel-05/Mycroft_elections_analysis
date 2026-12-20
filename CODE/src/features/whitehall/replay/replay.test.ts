import { describe, expect, it } from "vitest";
import { readAddress, writeAddress } from "./address";
import { buildAxis, callBars, callFrame, frameNear, frameOf, gapBars, playNext, ticksOf } from "./axis";
import { buildIndex, indexPrices, momentAt, raceIn } from "./engine";
import { buildNight, et, FEED_GAP, ODD } from "./fixture";
import { toMapMoment } from "./mapMoment";
import { shareCounted } from "../format";
import { elapsed, leadText, milestone, noVotes, priceText, restOf, seatSentence } from "./words";

const { night, prices } = buildNight();
const index = buildIndex(night);
const axis = buildAxis(night.frames);
const race = (code: string, at: number) => raceIn(index, momentAt(index, at), code)!;

describe("the time scale", () => {
  it("runs from 0 to 1, always forward, and gives the night most of the width", () => {
    const places = night.frames.map(axis.x);
    expect([places[0], places[places.length - 1]]).toEqual([0, 1]);
    expect(places.every((x, position) => position === 0 || x > places[position - 1])).toBe(true);
    expect(night.frames[axis.breakFrame!]).toBe(et(30));
    expect(axis.x(et(30))).toBeCloseTo(0.76);
  });
  it("finds the frame it drew", () => night.frames.forEach((at, frame) => expect(frameNear(axis, night.frames, axis.x(at))).toBe(frame)));
  it("is one plain scale when the steps never change", () => {
    const plain = buildAxis([0, 300, 600]);
    expect([plain.x(300), plain.breakX, plain.time(0.5)]).toEqual([0.5, null, 300]);
  });
  it("labels the night by hours and the rest by days", () => {
    const labels = ticksOf(axis, night.frames).map((tick) => tick.label);
    expect(labels.slice(0, 5)).toEqual(["6 PM", "8 PM", "10 PM", "12 AM", "2 AM"]);
    expect(labels[labels.length - 1]).toMatch(/^Nov \d+$/);
  });
});

describe("moving", () => {
  it("plays every frame of the night, skips quiet hours after it, and stops at the end", () => {
    const seen = [0];
    for (let next = playNext(index, axis, 0); next !== null; next = playNext(index, axis, next)) seen.push(next);
    expect(seen.slice(0, axis.breakFrame! + 1)).toEqual(Array.from({ length: axis.breakFrame! + 1 }, (_, frame) => frame));
    expect(seen[seen.length - 1]).toBe(night.frames.length - 1);
    const skipped = night.frames.map((_, frame) => frame).filter((frame) => !seen.includes(frame));
    expect(skipped.every((frame) => !index.activeFrames[frame])).toBe(true);
  });
  it("jumps between calls and says when there are no more", () => {
    const first = index.callFrames[0];
    expect(callFrame(index, 0, 1)).toBe(first);
    expect(callFrame(index, first, -1)).toBe(null);
    expect(callFrame(index, index.callFrames[1], -1)).toBe(first);
    expect(callFrame(index, night.frames.length - 1, 1)).toBe(null);
  });
  it("opens a link on the newest frame at or before its time", () => {
    expect(night.frames[frameOf(night.frames, et(21, 7))]).toBe(et(21, 5));
    expect([frameOf(night.frames, 0), frameOf(night.frames, 4e9)]).toEqual([0, night.frames.length - 1]);
  });
  it("marks calls and gaps where they happened", () => {
    expect(callBars(index, axis)).toHaveLength(index.callFrames.length);
    const gap = gapBars(index, axis).find((bar) => bar.x === axis.x(FEED_GAP[0]))!;
    expect(gap.x + gap.width).toBeCloseTo(axis.x(FEED_GAP[1]));
    expect(gap.size).toBeGreaterThan(0.6);
  });
});

describe("the address", () => {
  const read = (query: string) => readAddress(new URLSearchParams(query));
  it("comes back the same after a round trip", () => {
    const state = { year: 2026, at: et(21), race: "PA-07", lens: "leader", geography: "district", count: { office: "house", state: "AZ" } } as const;
    expect(readAddress(writeAddress(new URLSearchParams(), state))).toEqual({ ...state, unknownRace: null });
  });
  it("uses the names other map links use", () => {
    expect(writeAddress(new URLSearchParams(), { at: 1793757900, race: "GA-SEN", lens: "flip", geography: "county" }).toString()).toBe("at=1793757900&race=GA-SEN&lens=flip&layer=counties");
  });
  it("leaves defaults and other parameters alone", () => {
    expect(writeAddress(new URLSearchParams("x=1&race=PA-07&lens=flip"), { race: null, lens: "results", geography: "state", count: { office: "senate", state: null } }).toString()).toBe("x=1");
  });
  it("falls back on anything unreadable, and says which race it did not know", () => {
    expect(read("at=soon&lens=__proto__&layer=x&count=x&year=1999")).toEqual({ year: 2026, at: null, race: null, unknownRace: null, lens: "results", geography: "state", count: { office: "senate", state: null } });
    expect(read("race=ZZ-99").unknownRace).toBe("ZZ-99");
    expect(read("race=pa-7").race).toBe("PA-07");
  });
});

describe("words", () => {
  it("never rounds a share to finished or to nothing", () => {
    expect([null, 0, 0.2, 49.9, 99.6, 100, 100.04, 101.26].map(shareCounted)).toEqual(["–", "0%", "<1%", "49%", ">99%", "100%", "100%", "101.3%"]);
  });
  it("says why there are no votes", () => {
    expect(noVotes(race("CA-01", et(20)))).toBe("Polls are open until 11:00 PM ET.");
    expect(noVotes(race("CA-01", et(23)))).toBe("The polls closed at 11:00 PM ET. No votes are counted yet.");
    expect(noVotes(race(ODD.uncalled, et(18)))).toMatch(/not known/);
    expect(noVotes(race(ODD.unopposed[0], et(18)))).toMatch(/^Unopposed/);
  });
  it("uses a party letter only when the top two are of different parties", () => {
    expect(leadText(race(ODD.sameParty[0], night.end))).toMatch(/^\+[\d.]+, both Dem\.$/);
    expect(leadText(race(ODD.independent, night.end))).toMatch(/^(R|Other)\+/);
    expect(leadText(race("TX-01", night.end))).toMatch(/^[DR]\+/);
    expect(leadText(race(ODD.unopposed[0], night.end))).toBe("Unopposed");
  });
  it("gives a milestone as a time, a range or not reached", () => {
    expect(milestone({ at: et(22, 35) }, et(20))).toEqual({ when: "Nov 3, 10:35 PM ET", after: "2 h 35 min after close" });
    expect(milestone({ from: et(25), to: et(26, 15) }, et(20)).when).toBe("Nov 4, 1:00 AM to 2:15 AM ET");
    expect(milestone({ from: et(23), to: et(25) }, et(20)).when).toBe("Nov 3, 11:00 PM to Nov 4, 1:00 AM ET");
    expect(milestone(null, et(20)).when).toBe("Not reached");
  });
  it("counts in minutes, hours, then days", () => expect([2400, 7200, 9300, 6.5 * 86400].map(elapsed)).toEqual(["40 min", "2 h", "2 h 35 min", "6 days"]));
  it("leaves a missing price side missing", () => expect([priceText({ hour: 0, d: 0.62, r: null }), priceText(null)]).toEqual(["D 62¢ · R –", "No price"]));
  it("describes the seats in full", () => {
    const { senate } = momentAt(index, et(18));
    expect(seatSentence("Senate", senate)).toBe("Senate, 100 seats. 34 held by Democrats and not up; 31 held by Republicans and not up; 35 with polls open.");
    expect(restOf(senate)).toEqual([[35, "with polls open"]]);
  });
});

describe("what the map is given", () => {
  const at = et(23);
  const moment = momentAt(index, at);
  const map = toMapMoment(moment, indexPrices(prices));
  it("has every race, with the same facts as the panes", () => {
    expect(map.at).toBe(at);
    expect(map.results.size).toBe(470);
    for (const item of moment.races) {
      expect(map.results.get(item.code)).toEqual({
        leader: item.leader === null ? null : item.contest.candidates[item.leader].party, called: item.call?.party ?? null, votes: item.total,
        shareCounted: item.share, margin: item.margin, pollsClosed: item.pollsClosed, unopposed: item.contest.kind === "unopposed", runoff: item.status === "runoff", asOf: item.asOf,
      });
    }
  });
  it("keeps the states apart that the map draws differently", () => {
    const early = toMapMoment(momentAt(index, et(18)), null);
    expect(early.results.get("CA-01")).toMatchObject({ leader: null, called: null, votes: 0, shareCounted: null, pollsClosed: false });
    expect(toMapMoment(momentAt(index, et(23)), null).results.get("CA-01")).toMatchObject({ votes: 0, shareCounted: null, pollsClosed: true });
    expect(map.results.get(ODD.unopposed[0])!.unopposed).toBe(true);
    expect(toMapMoment(momentAt(index, night.end), null).results.get(ODD.runoff)).toMatchObject({ called: null, runoff: true });
  });
  it("leaves out races with no price, and gives each price its hour", () => {
    expect(map.prices.size).toBeGreaterThan(300);
    expect(map.prices.size).toBeLessThan(470);
    for (const mark of map.prices.values()) expect(at - mark.hour).toBeLessThan(3600);
    expect(toMapMoment(moment, null).prices.size).toBe(0);
  });
});
