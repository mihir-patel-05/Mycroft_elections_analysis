import { HOUSE_DISTRICT_CODES, SENATE_RACE_CODES } from "@/features/simulator/midterms/races2026";
import type { Party, RaceScore, RaceSignal, SignalId, SignalScore, SourceNote, V1Meta } from "../api/types";
import type { Answer } from "./scores";

/**
 * A made-up 2026 scorecard for tests: every one of the 470 races, with the gaps the real one has. Nothing here is a
 * real price, poll or result, and no screen imports it. Scores are computed from the races, so the parts agree.
 */
export const MOCK_CUTOFF = "2026-11-03T23:00:00.000Z";
const SOURCES: Record<SignalId, SourceNote> = {
  "kalshi-price": { name: "MOCK Kalshi hourly prices", url: "https://kalshi.com", asOf: "2026-11-03T23:00:00.000Z" },
  "poll-average": { name: "MOCK VoteHub poll averages", url: "https://votehub.com", asOf: "2026-11-02", note: "Averaged by us." },
};
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** The same numbers on every run. */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function mockRace(code: string, index: number, random: () => number): RaceScore {
  const senate = code.endsWith("-SEN");
  const base = { code, state: code.slice(0, 2), office: senate ? "senate" : "house", certified: index % 5 < 2 } as const;
  if (index % 94 === 11) return { ...base, winner: random() < 0.5 ? "D" : "R", winnerName: `MOCK Unopposed ${code}`, margin: null, signals: [] };
  if (index === 300) return { ...base, winner: null, winnerName: null, margin: null, certified: false, signals: [] };
  // A market that was exactly level favours no one. It is not right, and not one of the misses.
  if (code === "OH-09") return { ...base, winner: "D", winnerName: `MOCK Candidate ${code}`, margin: 1.2, signals: [{ signal: "kalshi-price", value: 0.5, favours: null, asOf: MOCK_CUTOFF, right: false, error: 0.25 }] };
  const lead = round((random() - 0.5) * (random() < 0.3 ? 12 : 70), 2);
  const winner: Party = code === "NE-SEN" ? "O" : lead > 0 ? "D" : "R";
  const signals: RaceSignal[] = [];
  if (random() < 0.84) {
    const seen = lead + (random() - 0.5) * 11;
    const value = Math.min(0.99, round(0.5 + Math.abs(seen) / 26, 2));
    const favours: Party = seen > 0 ? "D" : "R";
    const right = favours === winner;
    signals.push({ signal: "kalshi-price", value, favours, asOf: MOCK_CUTOFF, right, error: round((value - (right ? 1 : 0)) ** 2, 4) });
  }
  if (random() < (senate ? 0.9 : Math.abs(lead) < 8 ? 0.6 : 0.08)) {
    const seen = round(lead + (random() - 0.5) * 12, 1) || 0.1;
    const favours: Party = seen > 0 ? "D" : "R";
    signals.push({ signal: "poll-average", value: Math.abs(seen), favours, asOf: SOURCES["poll-average"].asOf!, right: favours === winner, error: round(Math.abs(seen - lead), 2) });
  }
  return { ...base, winner, winnerName: `MOCK Candidate ${code}`, margin: lead, signals };
}

const isLevel = (signal: RaceSignal) => signal.favours === null;
type Scored = { race: RaceScore; signal: RaceSignal };
const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const totals = (id: SignalId, rows: Scored[]) => ({
  id,
  brier: id === "kalshi-price" ? mean(rows.map((row) => row.signal.error)) : null,
  calledRight: { right: rows.filter((row) => row.signal.right).length, of: rows.length },
  averageError: id === "poll-average" ? mean(rows.map((row) => row.signal.error)) : null,
});

export function mockScorecard(): Answer {
  const random = randomFrom(2026);
  const races = [...SENATE_RACE_CODES.map((state) => `${state}-SEN`), ...HOUSE_DISTRICT_CODES].sort().map((code, index) => mockRace(code, index, random));
  return scorecardOf(races);
}

/** The answer the API would give for these races. */
export function scorecardOf(races: RaceScore[]): Answer {
  const rowsOf = (id: SignalId, from = races): Scored[] => from.flatMap((race) => race.signals.filter((item) => item.signal === id).map((signal) => ({ race, signal })));
  const ids: SignalId[] = ["kalshi-price", "poll-average"];
  const shared = races.filter((race) => race.signals.length === ids.length);
  const signals = ids.map((id): SignalScore => {
    const rows = rowsOf(id);
    const reasonFor = (race: RaceScore) => (!race.winner ? "No winner recorded yet" : race.margin === null ? "Unopposed" : id === "kalshi-price" ? "No market price at the cut-off" : "No public polling");
    const missing = races.filter((race) => !race.signals.some((item) => item.signal === id));
    return {
      ...totals(id, rows),
      label: id === "kalshi-price" ? "Kalshi market price" : "Polling average",
      type: id === "kalshi-price" ? "market price" : "poll average",
      scored: rows.length,
      of: races.length,
      notScored: [
        id === "kalshi-price" ? "No market price at the cut-off" : "No public polling", "Unopposed", "No winner recorded yet",
      ].map((reason) => {
        const codes = missing.filter((race) => reasonFor(race) === reason).map((race) => race.code);
        return { reason, count: codes.length, codes };
      }).filter((item) => item.count > 0),
      provisional: rows.filter((row) => !row.race.certified).length,
      certified: rows.filter((row) => row.race.certified).length,
      source: SOURCES[id],
    };
  });
  const prices = rowsOf("kalshi-price").filter((row) => !isLevel(row.signal));
  return {
    available: true,
    year: 2026,
    cutoff: MOCK_CUTOFF,
    signals,
    sameRaces: { races: shared.length, signals: ids.map((id) => totals(id, rowsOf(id, shared))) },
    misses: ids.flatMap((id) => rowsOf(id).filter((row) => !row.signal.right && !isLevel(row.signal)).sort((a, b) => b.signal.value - a.signal.value)
      .map(({ race, signal }) => ({ code: race.code, signal: id, value: signal.value, favoured: signal.favours!, winner: race.winner!, margin: race.margin }))),
    calibration: [{
      signal: "kalshi-price",
      bins: Array.from({ length: 20 }, (_, index) => {
        const inBin = prices.filter((row) => Math.min(19, Math.floor(row.signal.value * 20 + 1e-9)) === index);
        return {
          from: index / 20, to: (index + 1) / 20, races: inBin.length,
          meanPrice: mean(inBin.map((row) => row.signal.value)) ?? 0, wonShare: inBin.filter((row) => row.signal.right).length / (inBin.length || 1),
        };
      }).filter((bin) => bin.races > 0),
    }],
    races,
  };
}

export const MOCK_META: V1Meta = {
  contractVersion: "1.0.0",
  generatedAt: "2026-12-20T17:00:00.000Z",
  sources: [{ name: "MOCK results", url: null, asOf: "2026-12-19T22:00:00.000Z" }, ...Object.values(SOURCES)],
  limitations: ["A signal was level in OH-09. A tie favours no one and does not count as right."],
  isMockData: true,
};
