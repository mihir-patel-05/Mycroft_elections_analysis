import { describe, expect, it } from "vitest";
import type { ReplayContest } from "../api/types";
import { buildIndex, momentAt, raceIn } from "../replay/engine";
import { framesTo, NIGHT_START, raceNight, type RaceAnswer } from "./night";

const HOUR = 3600;
/** An invented race: two candidates, counts at the as-of times given. */
function answer(points: number[][], callAt: number | null): RaceAnswer {
  const contest: ReplayContest = {
    code: "XX-01", contestId: "c", office: "house", state: "XX", district: "01", kind: "normal", pollsClose: NIGHT_START,
    candidates: [{ id: "a", name: "Candidate A", party: "D", partyLabel: "Democratic" }, { id: "b", name: "Candidate B", party: "R", partyLabel: "Republican" }],
    points, final: { votes: points[points.length - 1].slice(2), total: 0, certified: false, asOf: 0 }, gaps: [],
  };
  const calls = callAt === null ? [] : [{ code: "XX-01", kind: "winner" as const, candidateId: "a", party: "D" as const, at: callAt, sourceTime: true, calledBy: "Desk", retractedAt: null }];
  return { available: true, contest, calls, prices: [], counties: [] };
}

describe("one race's night", () => {
  it("steps every 5 minutes on the night and ends on the last moment", () => {
    const frames = framesTo(NIGHT_START + HOUR + 60);
    expect(frames[1] - frames[0]).toBe(300);
    expect(frames.at(-1)).toBe(NIGHT_START + HOUR + 60);
    expect(framesTo(NIGHT_START - 10)).toEqual([NIGHT_START]);
  });

  it("puts each count on the frame that first shows it, and the engine reads it back", () => {
    const at = (minutes: number) => NIGHT_START + minutes * 60;
    const night = raceNight(answer([[at(-30), at(-30), 0, 0], [at(12), at(12), 60, 40], [at(14), at(14), 70, 50], [at(200), at(200), 600, 400]], at(100)));
    expect(night.frames.at(-1)).toBe(at(200));
    // The count at 0:14 replaces 0:12 before the 0:15 frame, so only the newer one is kept.
    expect(night.contests[0].points.map((point) => point.slice(1))).toEqual([[at(-30), 0, 0], [at(14), 70, 50], [at(200), 600, 400]]);
    const index = buildIndex(night);
    const race = raceIn(index, momentAt(index, at(20)), "XX-01")!;
    expect(race.votes).toEqual([70, 50]);
    expect(race.status).toBe("leading");
    expect(raceIn(index, momentAt(index, at(200)), "XX-01")!.status).toBe("called");
  });
});
