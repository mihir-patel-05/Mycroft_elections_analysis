import { describe, expect, it } from "vitest";
import type { Party, ReplayCall, ReplayContest } from "../api/types";
import { buildIndex, closestRaces, frameShowing, lastAtOrBefore, marginOf, momentAt, priceAt, raceIn, rank, type Moment, type ReplayNight } from "./engine";
import { buildNight, et, FEED_GAP, ODD } from "./fixture";

const fixture = buildNight();
const index = buildIndex(fixture.night);
const race = (code: string, at: number) => raceIn(index, momentAt(index, at), code)!;

/** A small night with one race, for exact cases. */
function tiny(contest: Partial<ReplayContest>, calls: Array<Partial<ReplayCall>> = []): ReplayNight {
  return {
    available: true, year: 2026, start: 0, firstClose: 100, lastCall: 400, end: 400, frames: [0, 100, 200, 300, 400],
    contests: [{
      code: "PA-07", contestId: "c", office: "house", state: "PA", district: "07", kind: "normal", pollsClose: 100,
      candidates: [{ id: "a", name: "A", party: "D", partyLabel: "Democratic" }, { id: "b", name: "B", party: "R", partyLabel: "Republican" }],
      points: [], final: { votes: [60, 40], total: 100, certified: false, asOf: 400 }, gaps: [], ...contest,
    }],
    calls: calls.map((call) => ({ code: "PA-07", kind: "winner", candidateId: "a", party: "D", at: 300, sourceTime: true, calledBy: "civicAPI decision desk", retractedAt: null, ...call })),
  };
}
const tinyAt = (night: ReplayNight, at: number) => momentAt(buildIndex(night), at).races[0];

describe("finding a snapshot", () => {
  it("takes the newest at or before the time", () => {
    expect([-1, 0, 5, 10, 15, 99].map((at) => lastAtOrBefore([0, 10, 20], at))).toEqual([-1, 0, 0, 1, 1, 2]);
    expect(lastAtOrBefore([], 5)).toBe(-1);
  });
  it("shows an event on the first frame at or after it", () => {
    expect([0, 1, 10, 11, 99].map((at) => frameShowing([0, 10, 20], at))).toEqual([0, 1, 1, 2, 2]);
  });
  it("gives every race the same snapshot a plain search would, at many moments", () => {
    const { frames, contests } = fixture.night;
    for (let frame = 0; frame < frames.length; frame += 17) {
      const moment = momentAt(index, frames[frame]);
      contests.forEach((contest, position) => {
        const point = [...contest.points].reverse().find(([at]) => at <= frame);
        expect(moment.races[position].votes).toEqual(point ? point.slice(2) : null);
        expect(moment.races[position].asOf).toBe(point ? point[1] : null);
      });
    }
  });
  it("ends on the stored count, never a filled-in one", () => {
    const last = momentAt(index, fixture.night.end);
    expect(last.races.every((item) => item.asOf! <= fixture.night.end)).toBe(true);
    expect(race("TX-01", fixture.night.end).total).toBe(fixture.night.contests[index.byCode.get("TX-01")!].final.total);
  });
});

describe("one race", () => {
  const points = [[1, 95, 0, 0], [2, 190, 30, 20], [3, 290, 25, 25], [4, 390, 70, 50]];
  it("tells polls open, no votes, leading, tied and called apart", () => {
    const night = tiny({ points }, [{ at: 400 }]);
    expect([0, 100, 200, 300, 400].map((at) => tinyAt(night, at).status)).toEqual(["open", "waiting", "leading", "tied", "called"]);
  });
  it("never turns no votes into zero", () => {
    const at = tinyAt(tiny({ points }), 100);
    expect([at.votes, at.share, at.margin, at.asOf, at.leader]).toEqual([null, null, null, null, null]);
  });
  it("counts the share from votes and the final count", () => {
    expect(tinyAt(tiny({ points }), 200).share).toBe(50);
    // A later correction lowered the count: say so, do not hide it.
    expect(tinyAt(tiny({ points }), 400).share).toBe(120);
  });
  it("keeps the snapshot's own time", () => expect(tinyAt(tiny({ points }), 300).asOf).toBe(290));
  it("gives a tie to nobody, in either order", () => {
    const at = tinyAt(tiny({ points }), 300);
    expect([at.leader, at.runnerUp, at.lead, at.margin]).toEqual([null, null, 0, 0]);
  });
  it("does not say polls are open when their closing time is not known", () => {
    expect(tinyAt(tiny({ points, pollsClose: null }), 0).status).toBe("waiting");
    expect(tinyAt(tiny({ points, pollsClose: null }), 0).pollsClosed).toBe(false);
  });
  it("shows votes counted before the state's last polls close", () => {
    const at = tinyAt(tiny({ points, pollsClose: 400 }), 200);
    expect([at.status, at.pollsClosed, at.total]).toEqual(["leading", false, 50]);
  });
  it("shows unopposed, until it is called", () => {
    const night = tiny({ kind: "unopposed", candidates: [{ id: "a", name: "A", party: "D", partyLabel: "Democratic" }], points: [] }, [{ at: 300 }]);
    expect([0, 200, 300].map((at) => tinyAt(night, at).status)).toEqual(["unopposed", "unopposed", "called"]);
  });
  it("shows a call made before any votes", () => {
    const at = tinyAt(tiny({ points: [] }, [{ at: 100 }]), 100);
    expect([at.status, at.votes]).toEqual(["called", null]);
  });
  it("drops a call from the moment it is withdrawn", () => {
    const night = tiny({ points }, [{ at: 200, retractedAt: 300 }, { at: 400, candidateId: "b", party: "R" }]);
    expect([200, 300, 400].map((at) => tinyAt(night, at).call?.party ?? null)).toEqual(["D", null, "R"]);
  });
  it("calls nobody the winner when two candidates go to a runoff", () => {
    const night = tiny({ points, kind: "runoff" }, [{ at: 200, kind: "runoff" }, { at: 300, kind: "runoff", candidateId: "b", party: "R" }]);
    expect([100, 200, 300].map((at) => tinyAt(night, at).status)).toEqual(["waiting", "runoff", "runoff"]);
    expect(tinyAt(night, 300).advanced.map((call) => call.party)).toEqual(["D", "R"]);
    expect(momentAt(buildIndex(night), 300).house).toMatchObject({ called: { D: 0, R: 0, O: 0 }, runoff: 1 });
  });
  it("marks the moments inside a gap and keeps the last snapshot", () => {
    const night = tiny({ points: points.slice(0, 2), gaps: [[200, 400]] });
    expect([100, 200, 300, 400].map((at) => tinyAt(night, at).inGap)).toEqual([false, true, true, false]);
    expect(tinyAt(night, 300).total).toBe(50);
  });
  it("hands back the same object while nothing changed, whichever way time moves", () => {
    const at = index.night.frames[200];
    const before = momentAt(index, at).races;
    expect(momentAt(index, at + 1).races.filter((item, position) => item === before[position]).length).toBe(470);
    momentAt(index, index.night.start);
    expect(momentAt(index, at).races).toEqual(before);
  });
});

describe("margins", () => {
  const party = (...parties: Party[]) => parties.map((item) => ({ party: item }));
  it("is Democratic minus Republican, of all votes", () => {
    expect(marginOf(party("D", "R", "O"), [50, 40, 10])).toBe(10);
    expect(marginOf(party("D", "R"), [0, 0])).toBe(null);
  });
  it("ranks candidates of one party like any others", () => {
    expect(rank([30, 70])).toEqual({ leader: 1, runnerUp: 0, lead: 40 });
    expect(rank([100])).toEqual({ leader: 0, runnerUp: null, lead: null });
    expect(rank([40, 40, 20])).toEqual({ leader: null, runnerUp: null, lead: 0 });
  });
});

describe("seats", () => {
  const added = (seats: Moment["senate"]) => seats.notUp.D + seats.notUp.R + seats.called.D + seats.called.R + seats.called.O
    + seats.leading.D + seats.leading.R + seats.leading.O + seats.tied + seats.runoff + seats.unopposed + seats.waiting + seats.open + seats.missing;
  it("always adds up to the whole chamber", () => {
    for (const at of index.night.frames) {
      const moment = momentAt(index, at);
      expect(added(moment.senate)).toBe(100);
      expect(added(moment.house)).toBe(435);
    }
  });
  it("starts with only the Senate seats not up", () => {
    const { senate, house } = momentAt(index, index.night.start);
    expect(senate).toMatchObject({ notUp: { D: 34, R: 31 }, called: { D: 0, R: 0, O: 0 }, leading: { D: 0, R: 0, O: 0 }, open: 35, missing: 0 });
    expect(house).toMatchObject({ notUp: { D: 0, R: 0 }, called: { D: 0, R: 0, O: 0 }, majority: 218, unopposed: ODD.unopposed.length });
  });
  it("counts races missing from the record instead of dropping them", () => {
    expect(momentAt(buildIndex(tiny({})), 400).house.missing).toBe(434);
    expect(momentAt(buildIndex(tiny({})), 400).senate.missing).toBe(35);
  });
  it("is the mirror image when the parties are swapped", () => {
    const swap = (party: Party): Party => (party === "D" ? "R" : party === "R" ? "D" : "O");
    const mirrored = buildIndex({
      ...fixture.night,
      contests: fixture.night.contests.map((contest) => ({ ...contest, candidates: contest.candidates.map((item) => ({ ...item, party: swap(item.party) })) })),
      calls: fixture.night.calls.map((call) => ({ ...call, party: swap(call.party) })),
    });
    for (const at of [et(21), et(23), et(30), index.night.end]) {
      const [a, b] = [momentAt(index, at), momentAt(mirrored, at)];
      expect([b.house.called.D, b.house.called.R, b.house.leading.D, b.house.leading.R]).toEqual([a.house.called.R, a.house.called.D, a.house.leading.R, a.house.leading.D]);
      expect(b.races.map((item) => item.status)).toEqual(a.races.map((item) => item.status));
      a.races.forEach((item, position) => item.margin !== null && expect(b.races[position].margin).toBeCloseTo(-item.margin, 9));
    }
  });
});

describe("the call log", () => {
  it("holds every call and withdrawal so far, in order", () => {
    const moment = momentAt(index, et(24));
    const log = index.log.slice(0, moment.logged);
    expect(log.every((entry) => entry.at <= et(24))).toBe(true);
    expect(index.log[moment.logged].at).toBeGreaterThan(et(24));
    expect(log.filter((entry) => entry.call.code === ODD.withdrawn).map((entry) => entry.kind)).toEqual(["called", "withdrawn"]);
    expect(index.log).toHaveLength(fixture.night.calls.length + 1);
  });
  it("says runoff, not called, for both candidates who go on", () => {
    expect(index.log.filter((entry) => entry.call.code === ODD.runoff).map((entry) => entry.kind)).toEqual(["runoff", "runoff"]);
  });
  it("stops on each call once, in order", () => {
    expect(index.callFrames).toEqual([...new Set(index.callFrames)].sort((a, b) => a - b));
    for (const entry of index.log) expect(index.callFrames).toContain(frameShowing(index.night.frames, entry.at));
  });
});

describe("the awkward races in the fixture", () => {
  it("has one of each", () => {
    expect(fixture.night.contests).toHaveLength(470);
    expect(race(ODD.early, et(19, 35)).status).toBe("called");
    expect(race(ODD.withdrawn, et(23, 30)).status).not.toBe("called");
    const [frame] = fixture.night.contests[index.byCode.get(ODD.tied)!].points[10];
    expect(race(ODD.tied, index.night.frames[frame]).status).toBe("tied");
  });
  it("has a gap for everyone still counting", () => {
    expect(momentAt(index, FEED_GAP[0] + 300).inGap).toBeGreaterThan(300);
    expect(momentAt(index, FEED_GAP[1]).inGap).toBe(0);
  });
});

describe("closest races", () => {
  const moment = momentAt(index, et(23));
  it("orders by the gap between the top two, and counts what it leaves out", () => {
    const { rows, tooEarly } = closestRaces(moment.races, "all", 12);
    const leads = rows.map((item) => item.lead!);
    expect(leads).toEqual([...leads].sort((a, b) => a - b));
    expect(rows.every((item) => item.share! >= 10)).toBe(true);
    expect(tooEarly).toBe(moment.races.filter((item) => item.lead !== null && item.share! < 10).length);
  });
  it("keeps to one chamber and leaves out unopposed races", () => {
    expect(closestRaces(moment.races, "senate", 99).rows.every((item) => item.contest.office === "senate")).toBe(true);
    expect(closestRaces(moment.races, "house", 999).rows.some((item) => item.contest.kind === "unopposed")).toBe(false);
  });
  it("measures two candidates of one party by their own gap, not by party", () => {
    const item = momentAt(index, index.night.end).races[index.byCode.get(ODD.sameParty[0])!];
    expect(item.margin).toBe(100);
    expect(item.lead).toBeLessThan(70);
  });
});

describe("prices", () => {
  const points: Array<[number, number | null, number | null]> = [[0, 0.6, 0.41], [3600, null, null], [7200, 0.7, null]];
  it("takes the newest mark at or before the moment, and skips empty hours", () => {
    expect(priceAt(points, -1)).toBe(null);
    expect(priceAt(points, 5000)).toEqual({ hour: 0, d: 0.6, r: 0.41 });
    expect(priceAt(undefined, 5000)).toBe(null);
  });
  it("does not fill in a missing side", () => expect(priceAt(points, 9000)).toEqual({ hour: 7200, d: 0.7, r: null }));
});

describe("speed", () => {
  it("works out a moment for 470 races well inside one 16 ms frame", () => {
    const fresh = buildIndex(fixture.night);
    const { frames } = fixture.night;
    momentAt(fresh, frames[0]);
    const times = frames.map((at) => {
      const start = performance.now();
      momentAt(fresh, at);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)];
    console.info(`momentAt: median ${times[times.length >> 1].toFixed(3)} ms, p95 ${p95.toFixed(3)} ms over ${frames.length} frames, ${fixture.night.contests.reduce((n, item) => n + item.points.length, 0)} snapshots`);
    expect(p95).toBeLessThan(16);
  });
});
