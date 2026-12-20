import { normaliseRaceCode } from "@/features/war-room/raceCodes";
import type { Epoch, Geography, RaceCode } from "../api/types";
import { MAP_LAYER_LABELS, type MapLayerId } from "../map/types";

/**
 * What a link to the replay keeps. `lens` (the map's layer) and `layer` (its geography) use the names and values
 * the rest of the site's map links use. Anything unreadable falls back to the default.
 */
export interface ReplayAddress {
  year: number;
  at: Epoch | null;
  race: RaceCode | null;
  /** What `race` said when it names no 2026 race, so the screen can say so. */
  unknownRace: string | null;
  lens: MapLayerId;
  geography: Geography;
  /** The count pane: a chamber, and a state for its counties. */
  count: { office: "senate" | "house"; state: string | null };
}

const LAYER_NAMES: Record<Geography, string> = { state: "states", district: "districts", county: "counties" };

export function readAddress(search: URLSearchParams): ReplayAddress {
  const year = Number(search.get("year") ?? 2026);
  const at = search.get("at");
  const race = search.get("race");
  const code = normaliseRaceCode(race ?? undefined);
  const lens = search.get("lens");
  const layer = search.get("layer");
  const count = /^(senate|house)(?:-([A-Z]{2}))?$/.exec(search.get("count") ?? "");
  return {
    year: [2020, 2024, 2026].includes(year) ? year : 2026,
    at: at && /^\d{9,10}$/.test(at) ? Number(at) : null,
    race: code,
    unknownRace: race && !code ? race.slice(0, 20) : null,
    lens: (Object.keys(MAP_LAYER_LABELS) as MapLayerId[]).find((key) => key === lens) ?? "results",
    geography: (Object.keys(LAYER_NAMES) as Geography[]).find((key) => LAYER_NAMES[key] === layer) ?? "state",
    count: { office: count?.[1] === "house" ? "house" : "senate", state: count?.[2] ?? null },
  };
}

/** The same query with some of it changed. Defaults are left out, except the moment: a link must always say which. */
export function writeAddress(search: URLSearchParams, patch: Partial<Omit<ReplayAddress, "unknownRace">>): URLSearchParams {
  const next = new URLSearchParams(search);
  const set = (key: string, value: string | null) => (value === null ? next.delete(key) : next.set(key, value));
  if (patch.year !== undefined) set("year", patch.year === 2026 ? null : String(patch.year));
  if (patch.at !== undefined) set("at", patch.at === null ? null : String(patch.at));
  if (patch.race !== undefined) set("race", patch.race);
  if (patch.lens !== undefined) set("lens", patch.lens === "results" ? null : patch.lens);
  if (patch.geography !== undefined) set("layer", patch.geography === "state" ? null : LAYER_NAMES[patch.geography]);
  if (patch.count !== undefined) {
    const { office, state } = patch.count;
    set("count", office === "senate" && !state ? null : `${office}${state ? `-${state}` : ""}`);
  }
  return next;
}
