import type { LiveRace } from "@/features/war-room/results/liveResults";
import type { SourceNote } from "../api/types";
import { dayOf } from "./words";

/** Where the count came from: the results feed, and the state when it certified (a day: the date is entered, not a time). */
export function resultSources(race: LiveRace): SourceNote[] {
  const feed = { name: race.meta.source.name, url: race.meta.source.url, asOf: race.updatedAt };
  const state = race.certification?.sourceUrl ?? (race.certified ? race.finalStatus?.sourceUrl : undefined);
  return state ? [feed, { name: "The state's certified results", url: state, asOf: dayOf(race.certification?.certifiedAt ?? race.finalStatus?.effectiveAt) }] : [feed];
}
