import { describe, expect, it } from "vitest";
import type { LiveCandidate, LiveRace } from "@/features/war-room/results/liveResults";
import { awaitingRunoff, certificationSteps, certifiedChange, chipsOf, decidingCount, headline, marginText, signed } from "./words";

/** Invented races. Names are made up. */
const person = (id: string, party: string | null, votes: number, total: number, call: LiveCandidate["call"] = null): LiveCandidate => ({
  id, candidacyId: `c-${id}`, name: `Candidate ${id}`, party, partyName: party === "D" ? "Democratic" : party === "R" ? "Republican" : "Independent",
  votes, pct: total ? (votes / total) * 100 : 0, isIncumbent: false, isWriteIn: false, fecId: null, call,
});
function race(rows: Array<[string, string | null, number]>, more: Partial<LiveRace> = {}, winner?: string): LiveRace {
  const total = rows.reduce((sum, row) => sum + row[2], 0);
  const candidates = rows.map(([id, party, votes]) => person(id, party, votes, total, id === winner ? "WINNER" : null)).sort((a, b) => b.votes - a.votes);
  const won = candidates.find((candidate) => candidate.id === winner) ?? null;
  return {
    code: "XX-01", contestId: "c", office: "US_HOUSE", title: "", candidates, totalVotes: total, pctCounted: null, pctKind: null, status: "COMPLETE", updatedAt: "",
    calls: won ? [{ candidateId: won.id, candidacyId: won.candidacyId, kind: "WINNER", calledAt: "2026-11-04T02:05:00.000Z", calledAtIsSourceTime: true, calledBy: "Desk" }] : [],
    winner: won, marginPts: null, isTestData: false, finalStatus: null, certified: false, certification: null, runoff: null, meta: {} as LiveRace["meta"], ...more,
  };
}
/** The same race with the parties swapped. */
const swap = (rows: Array<[string, string | null, number]>) => rows.map(([id, party, votes]) => [id, party === "D" ? "R" : party === "R" ? "D" : party, votes] as [string, string | null, number]);

describe("the head line", () => {
  const rows: Array<[string, string | null, number]> = [["a", "D", 5080], ["b", "R", 4920]];
  it("says hold or gain only once called, with the margin", () => {
    expect(headline(race(rows, {}, "a"), { party: "D", name: "Someone" })).toBe("Democratic hold, D+1.6");
    expect(headline(race(rows, {}, "a"), { party: "R", name: "Someone" })).toBe("Democratic gain, D+1.6");
    expect(headline(race(rows, {}, "a"), null)).toBe("Democratic win, D+1.6");
    expect(headline(race(rows), null)).toBe("Candidate a leads by 1.6 points, not called");
  });
  it("is the mirror image with the parties swapped", () => {
    expect(headline(race(swap(rows), {}, "a"), { party: "R", name: "Someone" })).toBe("Republican hold, R+1.6");
    expect(headline(race(swap(rows), {}, "a"), { party: "D", name: "Someone" })).toBe("Republican gain, R+1.6");
  });
  it("gives a tie to nobody", () => {
    expect(headline(race([["a", "D", 100], ["b", "R", 100]]), null)).toBe("Tied between Candidate a and Candidate b");
    expect(marginText(decidingCount(race([["a", "D", 100], ["b", "R", 100]])))).toBe("Tie");
  });
  it("uses points, not a party, between two of the same side", () => {
    expect(headline(race([["a", "D", 60], ["b", "D", 40]], {}, "a"), null)).toBe("Democratic win, 20.0 points");
  });
  it("says when nothing is counted or reported", () => {
    expect(headline(undefined, null)).toBe("No result reported");
    expect(headline(race([["a", "D", 0], ["b", "R", 0]]), null)).toBe("No votes reported");
    expect(headline(race([["a", "D", 0]], { finalStatus: { status: "UNOPPOSED", label: "Unopposed", lastChangedAt: "" } }, "a"), { party: "D", name: "x" })).toBe("Democratic hold, unopposed");
  });
  it("takes a runoff's winner from the runoff, never the first round", () => {
    const first: Array<[string, string | null, number]> = [["a", "D", 400], ["b", "R", 350], ["c", "R", 250]];
    const advanced = race(first, {
      finalStatus: { status: "RUNOFF", label: "Runoff", lastChangedAt: "" },
      calls: ["a", "b"].map((id) => ({ candidateId: id, candidacyId: `c-${id}`, kind: "ADVANCED" as const, calledAt: "", calledAtIsSourceTime: true, calledBy: "Desk" })),
    });
    expect(awaitingRunoff(advanced).map((candidate) => candidate.id)).toEqual(["a", "b"]);
    expect(headline(advanced, null)).toBe("To a runoff between Candidate a and Candidate b");
    const decided = { ...advanced, runoff: { sourceUrl: "https://example.gov", results: [{ candidateId: "a", candidacyId: "c-a", votes: 480, isWinner: false }, { candidateId: "b", candidacyId: "c-b", votes: 520, isWinner: true }] } };
    expect(headline(decided, { party: "R", name: "x" })).toBe("Republican hold in a runoff, R+4.0");
    expect(chipsOf(decided, { redrawn: false, special: false }).map((chip) => chip.text)).toContain("Decided in a runoff");
  });
});

describe("chips", () => {
  it("reads certified from the certification state, not an unopposed status", () => {
    const unopposed = race([["a", "D", 100]], { certified: true, finalStatus: { status: "UNOPPOSED", label: "Unopposed", lastChangedAt: "" } }, "a");
    const texts = chipsOf(unopposed, { redrawn: true, special: false }).map((chip) => chip.text);
    expect(texts[0]).toBe("Certified");
    expect(texts).toEqual(expect.arrayContaining(["Unopposed", "Redrawn for 2026"]));
    expect(texts[1]).toMatch(/^Called by Desk, Nov 3, 9:05 PM ET$/);
    expect(chipsOf(race([["a", "D", 1], ["b", "R", 2]]), { redrawn: false, special: false }).map((chip) => chip.text)).toEqual(["Not certified", "Not called"]);
  });
});

describe("certification", () => {
  const record = {
    certifiedAt: "2026-12-04T17:00:00.000Z", sourceUrl: "https://sos.example.gov", countsFrom: "STATE" as const,
    lastUnofficial: { snapshotId: "s", asOf: "2026-11-20T12:00:00.000Z", totalVotes: 10_000 }, totalChange: 12,
    candidates: [
      { candidateId: "a", candidacyId: "c-a", votes: 5090, lastUnofficialVotes: 5080, change: 10 },
      { candidateId: "b", candidacyId: "c-b", votes: 4922, lastUnofficialVotes: 4920, change: 2 },
    ],
  };
  const certified = race([["a", "D", 5090], ["b", "R", 4922]], {
    certified: true, certification: record,
    finalStatus: { status: "CERTIFIED", label: "Certified", lastChangedAt: "2026-12-04T17:00:00.000Z", effectiveAt: "2026-12-04T17:00:00.000Z", certificationDeadline: "2026-12-08" },
  }, "a");

  it("lists only what is recorded, in order", () => {
    expect(certificationSteps(certified).map((step) => step.key)).toEqual(["unofficial", "certified", "deadline"]);
    expect(certificationSteps(race([["a", "D", 1]]))).toEqual([]);
  });
  it("sets the last unofficial count beside the certified one", () => {
    const change = certifiedChange(certified)!;
    expect(change.total).toEqual({ before: 10_000, after: 10_012, change: 12 });
    expect(change.rows.map((row) => [row.candidateId, row.before, row.after])).toEqual([["a", 5080, 5090], ["b", 4920, 4922]]);
    expect(change.margin!.before).toBeCloseTo(1.6);
    expect(change.margin!.after).toBeCloseTo(((5090 - 4922) / 10_012) * 100);
    expect(certifiedChange(race([["a", "D", 1]]))).toBeNull();
  });
  it("leaves a margin unknown when a candidate had no unofficial number", () => {
    const missing = { ...certified, certification: { ...record, candidates: [{ ...record.candidates[0], lastUnofficialVotes: null, change: null }, record.candidates[1]] } };
    expect(certifiedChange(missing)!.margin!.before).toBeNull();
    expect(signed(null)).toBeNull();
    expect([signed(12), signed(-3), signed(0)]).toEqual(["+12", "−3", "0"]);
  });
});
