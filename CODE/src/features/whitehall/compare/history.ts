import type { ElectionId, Office, PlaceData, PlaceElection } from "../api/types";
import { margin } from "../format";
import { settled } from "./rows";

/** One place's results over time: what to call each one, which can be set against each other, and where to draw them. */

/**
 * A House result from before the district was redrawn. The district's number is
 * the same but the place is not, so they are listed apart.
 */
export const onEarlierLines = (data: PlaceData, result: PlaceElection) => data.place.kind === "district" && result.earlierLines;

export const splitByLines = (data: PlaceData) => ({
  current: data.elections.filter((result) => !onEarlierLines(data, result)),
  earlier: data.elections.filter((result) => onEarlierLines(data, result)),
});

/** "2020 Senate, special runoff". */
export function resultLabel({ election, special, stage }: PlaceElection) {
  const kind = [special && "special", stage === "runoff" && "runoff"].filter(Boolean).join(" ");
  return kind ? `${election.label}, ${kind}` : election.label;
}
/** The margin, or the reason there is none. */
export const resultText = (result: PlaceElection) =>
  result.status === "unopposed" ? (result.margin === null ? "Unopposed" : "Not two-sided") : result.status === "no-result" || result.margin === null ? "No result" : margin(result.margin);
export const hasMargin = (result: PlaceElection) => result.status === "ok" && result.margin !== null;

/** Where one election has several results here: the regular race before a special, and a runoff before the round it settled. */
const rank = (result: PlaceElection) => (result.special ? 0 : 2) + (result.stage === "runoff" ? 1 : 0);
/** One deciding result for each election, newest first. */
export function decidingResults(data: PlaceData): PlaceElection[] {
  const best = new Map<ElectionId, PlaceElection>();
  for (const result of data.elections) {
    const held = best.get(result.election.id);
    if (!held || rank(result) > rank(held)) best.set(result.election.id, result);
  }
  return [...best.values()].sort((a, b) => b.election.year - a.election.year);
}

/** The results behind a comparison of these elections: not every round or special held the same year. */
export const pickedResults = (data: PlaceData, elections: ElectionId[]) => new Set(decidingResults(data).filter((result) => elections.includes(result.election.id)));

/** Whether two results are for the same place on the ground. */
const sameLines = (data: PlaceData, a: PlaceElection, b: PlaceElection) => {
  const earlier = [onEarlierLines(data, a), onEarlierLines(data, b)];
  return earlier[0] === earlier[1] && (!earlier[0] || a.election.lines === b.election.lines);
};

export type PlaceChange = { swing: number; votesChange: number | null } | { reason: string };
export function placeChange(data: PlaceData, from: PlaceElection, to: PlaceElection): PlaceChange {
  if (!sameLines(data, from, to)) return { reason: `District lines changed; not comparable. ${data.place.name} covered a different area in ${from.election.year} than in ${to.election.year}.` };
  for (const result of [from, to]) {
    if (result.status === "unopposed") return { reason: `${resultLabel(result)} did not have both a Democrat and a Republican, so there is no two-sided margin to compare.` };
    if (!hasMargin(result)) return { reason: `We have no result here for ${resultLabel(result)}.` };
  }
  return {
    swing: settled(to.margin! - from.margin!),
    votesChange: from.tally?.total && to.tally ? (to.tally.total / from.tally.total - 1) * 100 : null,
  };
}

/** The newest two elections for one office that can be compared here, otherwise the newest two of any kind. */
export function defaultPair(data: PlaceData): { from: PlaceElection; to: PlaceElection } | null {
  const results = decidingResults(data);
  const works = (from: PlaceElection, to: PlaceElection) => from.election.year < to.election.year && "swing" in placeChange(data, from, to);
  for (const to of results) {
    const from = results.find((result) => result.election.office === to.election.office && works(result, to));
    if (from) return { from, to };
  }
  for (const to of results) {
    const from = results.find((result) => works(result, to));
    if (from) return { from, to };
  }
  return null;
}

export const OFFICE_LETTER: Record<Office, string> = { president: "P", senate: "S", house: "H" };

export interface HistoryMark { result: PlaceElection; x: number; y: number; letter: string }
export interface HistoryChart {
  marks: HistoryMark[];
  /** Pairs of marks to join: the same office, on the same lines. */
  joins: Array<[HistoryMark, HistoryMark]>;
  years: Array<{ year: number; x: number }>;
  grid: Array<{ value: number; y: number }>;
  /** Where the hatched "earlier district lines" band ends, or null. */
  earlierTo: number | null;
  /** Results with no margin to draw. They are named under the chart. */
  undrawn: PlaceElection[];
}
export interface Frame { left: number; right: number; top: number; bottom: number }

export function historyChart(data: PlaceData, frame: Frame): HistoryChart {
  const drawn = data.elections.filter(hasMargin);
  const years = [...new Set(data.elections.map((result) => result.election.year))].sort((a, b) => a - b);
  const first = years[0] ?? 0, span = (years.at(-1) ?? 0) - first;
  const inset = 34;
  const x = (year: number) => (span === 0 ? (frame.left + frame.right) / 2 : frame.left + inset + ((year - first) / span) * (frame.right - frame.left - inset * 2));
  // The same distance up and down, so neither party's results look bigger.
  const limit = Math.max(10, Math.ceil(Math.max(0, ...drawn.map((result) => Math.abs(result.margin!))) / 10) * 10);
  const y = (value: number) => frame.top + ((limit - value) / (2 * limit)) * (frame.bottom - frame.top);
  // Offices voted on the same day sit side by side.
  const gap = years.length > 1 ? Math.min(...years.slice(1).map((year, index) => x(year) - x(years[index]))) : 60;
  const nudge = Math.min(17, gap / 3);
  const shift: Record<Office, number> = { president: -nudge, senate: 0, house: nudge };
  const several = new Set(drawn.map((result) => result.election.office)).size > 1;

  const marks = drawn.map((result) => ({
    result, letter: OFFICE_LETTER[result.election.office], y: y(result.margin!),
    x: x(result.election.year) + (several ? shift[result.election.office] : 0),
  }));
  const deciding = decidingResults(data);
  const joins: HistoryChart["joins"] = [];
  for (const office of Object.keys(OFFICE_LETTER) as Office[]) {
    const line = deciding.filter((result) => result.election.office === office && !result.special).reverse();
    for (let index = 1; index < line.length; index += 1) {
      const [a, b] = [line[index - 1], line[index]];
      // A year with no margin breaks the line instead of being drawn through.
      if (hasMargin(a) && hasMargin(b) && sameLines(data, a, b)) joins.push([marks.find((mark) => mark.result === a)!, marks.find((mark) => mark.result === b)!]);
    }
  }
  const earlierYears = splitByLines(data).earlier.map((result) => result.election.year);
  const lastEarlier = earlierYears.length ? Math.max(...earlierYears) : null;
  const next = lastEarlier === null ? undefined : years.find((year) => year > lastEarlier);
  return {
    marks, joins,
    years: years.map((year) => ({ year, x: x(year) })),
    grid: [limit, limit / 2, 0, -limit / 2, -limit].map((value) => ({ value, y: y(value) })),
    earlierTo: lastEarlier === null ? null : next === undefined ? frame.right : (x(lastEarlier) + x(next)) / 2,
    undrawn: data.elections.filter((result) => !hasMargin(result)),
  };
}
