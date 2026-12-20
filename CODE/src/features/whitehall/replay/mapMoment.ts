import type { MapMoment } from "../map/types";
import { priceAt, type Moment, type PriceIndex } from "./engine";

/** The engine's moment in the shape the map reads. `shareCounted` is a percentage, like every other share. */
export function toMapMoment(moment: Moment, prices: PriceIndex | null): MapMoment {
  const results: MapMoment["results"] = new Map();
  const marks: MapMoment["prices"] = new Map();
  for (const race of moment.races) {
    results.set(race.code, {
      leader: race.leader === null ? null : race.contest.candidates[race.leader].party,
      called: race.call?.party ?? null,
      votes: race.total,
      shareCounted: race.share,
      margin: race.margin,
      pollsClosed: race.pollsClosed,
      unopposed: race.contest.kind === "unopposed",
      runoff: race.status === "runoff",
      asOf: race.asOf,
    });
    const mark = priceAt(prices?.get(race.code), moment.at);
    if (mark) marks.set(race.code, mark);
  }
  return { at: moment.at, results, prices: marks };
}
