import type { LiveCandidate, LiveRace } from "@/features/war-room/results/liveResults";

/** Invented races. Names are made up. */
export const person = (id: string, party: string | null, votes: number, total: number, call: LiveCandidate["call"] = null): LiveCandidate => ({
  id, candidacyId: `c-${id}`, name: `Candidate ${id}`, party, partyName: party === "D" ? "Democratic" : party === "R" ? "Republican" : "Independent",
  votes, pct: total ? (votes / total) * 100 : 0, isIncumbent: false, isWriteIn: false, fecId: null, call,
});
export function race(rows: Array<[string, string | null, number]>, more: Partial<LiveRace> = {}, winner?: string): LiveRace {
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
export const swap = (rows: Array<[string, string | null, number]>) => rows.map(([id, party, votes]) => [id, party === "D" ? "R" : party === "R" ? "D" : party, votes] as [string, string | null, number]);
