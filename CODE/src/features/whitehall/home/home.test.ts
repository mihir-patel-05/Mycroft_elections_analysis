import { describe, expect, it } from "vitest";
import type { FinalStatusKind } from "@/features/election-dashboard/types";
import type { LiveBoard, LiveCandidate, LiveRace } from "@/features/war-room/results/liveResults";
import { buildCertLayer } from "./certLayer";
import { anyRecorded, nextDeadlines, overdue, statesCertification } from "./certification";
import { liveSeats } from "./seats";
import { countStatus, groupOf, openRaces, RACE_CODES } from "./status";
import { chamberClause, controlLine, statusSentence } from "./words";
import type { ChamberSeats } from "../replay/engine";

// Invented races: names and numbers are made up.
type Spec = {
  parties?: Array<string | null>;
  votes?: number[];
  winner?: number;
  advanced?: number[];
  status?: FinalStatusKind | null;
  certified?: boolean;
  deadline?: string;
  runoffWinner?: number;
  label?: string;
};

function race(code: string, spec: Spec = {}): LiveRace {
  const parties = spec.parties ?? ["D", "R"];
  const votes = spec.votes ?? parties.map((_, index) => 1000 - index * 100);
  const total = votes.reduce((sum, value) => sum + value, 0);
  const candidates: LiveCandidate[] = parties.map((party, index) => ({
    id: `${code}-${index}`, candidacyId: `${code}-c${index}`, name: `Candidate ${String.fromCharCode(65 + index)}`, party, partyName: party,
    votes: votes[index], pct: total ? (votes[index] / total) * 100 : 0, isIncumbent: false, isWriteIn: false, fecId: null,
    call: spec.winner === index ? "WINNER" : spec.advanced?.includes(index) ? "ADVANCED" : null,
  }));
  const calls = candidates.filter((candidate) => candidate.call).map((candidate) => ({
    candidateId: candidate.id, candidacyId: candidate.candidacyId, kind: candidate.call!, calledAt: "2026-11-10T15:00:00Z", calledAtIsSourceTime: true, calledBy: "civicAPI decision desk",
  }));
  const status = spec.status === undefined ? "STABLE" : spec.status;
  return {
    code, contestId: code, office: code.endsWith("-SEN") ? "US_SENATE" : "US_HOUSE", title: code, candidates, totalVotes: total,
    pctCounted: null, pctKind: null, status: "COMPLETE", updatedAt: "2026-11-20T12:00:00Z", calls,
    winner: spec.winner === undefined ? null : candidates[spec.winner], marginPts: null, isTestData: false,
    finalStatus: status === null ? null : {
      status, label: spec.label ?? `${status} label`, lastChangedAt: "2026-11-18T12:00:00Z",
      ...(spec.deadline ? { certificationDeadline: spec.deadline, certificationDeadlineSourceUrl: "https://example.org/deadline" } : {}),
      ...(spec.certified ? { effectiveAt: "2026-12-01T17:00:00Z", sourceUrl: "https://example.org/certified" } : {}),
      ...(spec.runoffWinner === undefined ? {} : { runoff: { sourceUrl: "https://example.org/runoff", results: candidates.map((candidate, index) => ({ candidateId: candidate.id, candidacyId: candidate.candidacyId, votes: 10, isWinner: index === spec.runoffWinner })) } }),
    },
    certified: spec.certified ?? false,
    meta: {} as LiveRace["meta"],
  };
}

function board(races: LiveRace[], fill?: (code: string) => LiveRace | null): LiveBoard {
  const map = new Map(races.map((item) => [item.code, item]));
  if (fill) for (const code of RACE_CODES) if (!map.has(code)) { const made = fill(code); if (made) map.set(code, made); }
  return { races: map, waiting: 0, source: {} as LiveBoard["source"], attribution: "", freshness: "STALE", updatedAt: "2026-11-28T12:00:00Z", isTestData: false, isMock: false };
}

/** Every other race called for the party named, so a test can change a few. */
const calledFor = (party: "D" | "R") => (code: string) => race(code, { parties: party === "D" ? ["D", "R"] : ["R", "D"], winner: 0 });

describe("seats", () => {
  it("counts calls by the replay's rules, and never adds a lead to a party's seats", () => {
    const seats = liveSeats(board([
      race("PA-07", { winner: 1 }),
      race("PA-08", { status: "COUNTING" }),
      race("GA-SEN", { winner: 0 }),
    ]));
    expect(seats.house.called).toEqual({ D: 0, R: 1, O: 0 });
    expect(seats.house.leading).toEqual({ D: 1, R: 0, O: 0 });
    expect(seats.house.missing).toBe(433);
    expect(seats.senate.called.D).toBe(1);
    expect(seats.senate.notUp).toEqual({ D: 34, R: 31 });
  });

  it("gives a runoff's seat to nobody until its result is recorded, then to its winner", () => {
    const waiting = liveSeats(board([race("LA-05", { parties: ["R", "R", "D"], advanced: [0, 1], status: "RUNOFF" })]));
    expect(waiting.house.runoff).toBe(1);
    expect(waiting.house.called).toEqual({ D: 0, R: 0, O: 0 });
    const decided = liveSeats(board([race("LA-05", { parties: ["D", "R"], advanced: [0, 1], status: "RUNOFF", runoffWinner: 1 })]));
    expect(decided.house.called.R).toBe(1);
  });

  it("leaves a tie with no one and is the same both ways", () => {
    const tied = liveSeats(board([race("OH-09", { votes: [500, 500] })]));
    expect(tied.house.tied).toBe(1);
    const d = liveSeats(board([], calledFor("D"))).house;
    const r = liveSeats(board([], calledFor("R"))).house;
    expect([d.called.D, d.called.R]).toEqual([r.called.R, r.called.D]);
  });
});

describe("count status", () => {
  it("puts every race in one group, and the groups add up to 470", () => {
    const status = countStatus(board([
      race("FL-10", { parties: ["D"], votes: [0], winner: 0, status: "UNOPPOSED", certified: true }),
      race("FL-11", { parties: ["R"], votes: [0], winner: 0, status: "UNOPPOSED" }),
      race("AZ-06", { status: "RECOUNT" }),
      race("CA-13", { status: "CONTESTED", winner: 0 }),
      race("AK-00", { status: "RANKED_CHOICE" }),
      race("CA-22", { status: "COUNTING" }),
      race("NY-01", { status: null }),
      race("LA-05", { advanced: [0, 1], status: "RUNOFF" }),
    ], (code) => (code === "ME-02" ? null : race(code, { winner: 0 }))));
    expect(status.counts).toEqual({ certified: 1, stable: 461, counting: 3, disputed: 2, runoff: 1, unopposed: 1, missing: 1 });
    expect(status.rankedChoice).toBe(1);
    expect(Object.values(status.counts).reduce((sum, value) => sum + value, 0)).toBe(470);
  });

  it("counts a certified unopposed race as certified, not by its finalStatus", () => {
    expect(groupOf(race("FL-10", { parties: ["D"], votes: [0], status: "UNOPPOSED", certified: true }))).toBe("certified");
  });

  it("lists the races not settled, each with its margin, and leaves out the called and the unopposed", () => {
    const rows = openRaces(board([
      race("AZ-06", { status: "RECOUNT", votes: [5015, 4985] }),
      race("TX-34", { parties: ["R", "R"], votes: [510, 490] }),
      race("LA-05", { parties: ["R", "R"], advanced: [0, 1], status: "RUNOFF", certified: true }),
      race("CA-22", { parties: ["R", "D"], status: "COUNTING", votes: [502, 498] }),
      race("FL-11", { parties: ["R"], votes: [0], status: "UNOPPOSED" }),
    ], calledFor("D")));
    expect(rows.map((row) => row.code)).toEqual(["CA-22", "AZ-06", "LA-05", "TX-34"]);
    expect(rows.map((row) => row.margin)).toEqual(["R+0.4", "D+0.3", "5.3 pts", "2.0 pts"]);
    expect(rows.find((row) => row.code === "LA-05")!.call).toBe("To a runoff");
    expect(openRaces(board([], (code) => race(code, { winner: 0 })))).toEqual([]);
  });

  it("lists a race the source doesn't have as not reported", () => {
    const rows = openRaces(board([], (code) => (code === "ME-02" ? null : race(code, { winner: 0 }))));
    expect(rows).toMatchObject([{ code: "ME-02", group: "missing", outstanding: "No result from the source" }]);
  });
});

describe("certification by state", () => {
  it("records nothing until a race is certified or a deadline entered", () => {
    const states = statesCertification(board([], (code) => race(code, { winner: 0 })));
    expect(states).toHaveLength(50);
    expect(anyRecorded(states)).toBe(false);
    expect(states.every((row) => row.standing === "awaiting")).toBe(true);
  });

  it("certifies a state only when every federal race in it is certified", () => {
    const states = statesCertification(board([
      race("DE-00", { winner: 0, certified: true }), race("DE-SEN", { winner: 0, certified: true }),
      race("VT-00", { winner: 0, certified: true }),
      race("AZ-06", { status: "RECOUNT", deadline: "2026-12-08" }),
      race("CA-01", { winner: 0, deadline: "2026-12-11" }),
      race("NY-01", { winner: 0, deadline: "2026-12-01" }),
    ], (code) => race(code, { winner: 0 })));
    const by = new Map(states.map((row) => [row.state, row]));
    expect(by.get("DE")!.standing).toBe("certified");
    expect(by.get("VT")!.standing).toBe("certified");
    expect(by.get("AZ")!.standing).toBe("open");
    expect(by.get("AZ")!.open).toEqual(["AZ-06"]);
    expect(by.get("CA")!.standing).toBe("awaiting");
    expect(anyRecorded(states)).toBe(true);
    expect(nextDeadlines(states, "2026-12-05").map(({ date, states: rows }) => [date, rows.map((row) => row.state)])).toEqual([["2026-12-08", ["AZ"]], ["2026-12-11", ["CA"]]]);
    expect(overdue(states, "2026-12-05").map((row) => row.state)).toEqual(["NY"]);
  });

  it("draws the layer by state, with only the legend entries in use", () => {
    const states = statesCertification(board([race("DE-00", { winner: 0, certified: true }), race("DE-SEN", { winner: 0, certified: true })], (code) => race(code, { winner: 0 })));
    const layer = buildCertLayer(states, { name: "Whitehall editors", url: null, asOf: null });
    const view = layer.views.state!;
    expect(layer.views.district).toBeUndefined();
    expect(view.legend.map((item) => item.label)).toEqual(["Every federal race certified", "Counting finished, not certified yet"]);
    expect(view.styles.get("DE")).toEqual({ fill: "ink", pattern: "solid" });
    expect(view.describe("DE").lines[0]).toBe("2 of 2 federal races certified.");
  });
});

describe("words", () => {
  const seats = (d: number, r: number, extra: Partial<ChamberSeats> = {}): ChamberSeats => ({
    seats: 435, majority: 218, notUp: { D: 0, R: 0 }, called: { D: d, R: r, O: 0 }, leading: { D: 0, R: 0, O: 0 },
    tied: 0, runoff: 0, unopposed: 0, waiting: 0, open: 0, missing: 0, ...extra,
  });

  it("names the larger side first, and the same way for either party", () => {
    expect(chamberClause("House", seats(221, 211))).toBe("In the House, Democrats 221, Republicans 211, 3 without a call.");
    expect(chamberClause("House", seats(211, 221))).toBe("In the House, Republicans 221, Democrats 211, 3 without a call.");
    expect(chamberClause("House", seats(217, 217))).toBe("In the House, Democrats and Republicans 217 each, 1 without a call.");
  });

  it("says who has a majority, and gives a 50–50 Senate to no party", () => {
    expect(controlLine("House", seats(218, 210), null)).toBe("Democrats have a majority of the House's called seats.");
    expect(controlLine("House", seats(210, 218), null)).toBe("Republicans have a majority of the House's called seats.");
    const senate = { ...seats(16, 19), seats: 100, majority: 51, notUp: { D: 34, R: 31 } };
    expect(controlLine("Senate", senate, "the vice president (R)")).toBe("The Senate is split 50–50; the vice president (R) breaks ties.");
    expect(controlLine("House", seats(200, 200), null)).toBe("No party has a majority of the House's called seats yet.");
  });

  it("counts the races in words, leaving out empty groups", () => {
    const counts = { certified: 0, stable: 463, counting: 0, disputed: 0, runoff: 2, unopposed: 5, missing: 0 };
    expect(statusSentence({ counts, total: 470, rankedChoice: 0 })).toBe("0 of 470 races certified, 463 unchanged since their last count, 2 in a runoff, 5 unopposed.");
  });
});

describe("last change", () => {
  it("is a recount or certification recorded after the count last moved", () => {
    const recount = race("AZ-06", { status: "RECOUNT", certified: false });
    recount.finalStatus!.effectiveAt = "2026-11-24T17:00:00Z";
    expect(openRaces(board([recount], (code) => race(code, { winner: 0 })))[0].changed).toBe("2026-11-24T17:00:00Z");
  });
});
