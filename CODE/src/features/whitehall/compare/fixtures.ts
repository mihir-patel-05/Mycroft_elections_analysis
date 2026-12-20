import type { CompareData, CompareRow, ElectionInfo, Geography, PlaceElection, Tally } from "../api/types";

/** Made-up answers in the API's shapes, for the tests in this folder. */

const SOURCE = { name: "Test results file", url: null, asOf: "2026-12-01T12:00:00Z" };
export const election = (id: string, geographies: Geography[], more: Partial<ElectionInfo> = {}): ElectionInfo => {
  const [year, office] = id.split("-") as [string, ElectionInfo["office"]];
  const name = { president: "President", senate: "Senate", house: "House" }[office];
  return { id, year: Number(year), office, label: `${year} ${name}`, geographies, status: "final", source: SOURCE, hasReplay: false, hasScorecard: false, ...more };
};
export const ELECTIONS = [
  election("2020-president", ["state", "county"]),
  election("2024-president", ["state", "county"]),
  election("2022-house", ["district"], { lines: "2022" }),
  election("2024-house", ["district"], { lines: "2024" }),
  election("2026-house", ["district", "county"], { lines: "2026", status: "provisional" }),
];
export const byId = (id: string) => ELECTIONS.find((item) => item.id === id)!;

export const tally = (d: number, r: number, o = 0): Tally => ({ d, r, o, total: d + r + o });
const marginOf = (votes: Tally) => ((votes.d - votes.r) / votes.total) * 100;

export function row(place: string, name: string, from: Tally | null, to: Tally | null, more: Partial<CompareRow> = {}): CompareRow {
  const compared = from && to;
  return {
    place, name, state: /^[A-Z]/.test(place) ? place.slice(0, 2) : "PA", from, to,
    marginFrom: from && marginOf(from), marginTo: to && marginOf(to), swing: compared ? marginOf(to) - marginOf(from) : null,
    status: compared ? "compared" : "no-result", provisional: false,
    facts: { population: 10_000, density: 50, medianIncome: 60_000, bachelors: 25 }, ...more,
  };
}

export function compareData(rows: CompareRow[], more: Partial<CompareData> = {}): CompareData {
  const counts: CompareData["counts"] = { compared: 0, "boundaries-changed": 0, redrawn: 0, unopposed: 0, "no-contest": 0, "no-result": 0 };
  for (const item of rows) counts[item.status] += 1;
  return {
    from: byId("2020-president"), to: byId("2024-president"), geography: "county", differentOffices: false,
    formula: "swing = later margin - earlier margin", rows, counts, factsSource: null, ...more,
  };
}

export function result(id: string, votes: Tally | null, more: Partial<PlaceElection> = {}): PlaceElection {
  return {
    election: byId(id), raceCode: null, special: false, stage: "general", tally: votes, margin: votes && marginOf(votes),
    candidates: [], status: votes ? "ok" : "no-result", provisional: false, earlierLines: false, ...more,
  };
}
