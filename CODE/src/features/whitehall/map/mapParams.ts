import { DEFAULT_CENSUS_METRIC } from "@/features/election-monitor/censusMap";
import { stateFipsToPostal } from "@/features/election-monitor/map/fips";
import { districtSelectionPatch, selectedDistricts, toggleItem } from "@/features/election-monitor/selection";
import type { MapLayer } from "@/features/election-monitor/types";
import type { MonitorParams } from "@/features/election-monitor/useMonitorParams";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import { theaterLayer } from "@/features/war-room/theater";
import type { Geography, PlaceId } from "../api/types";
import { placeKind } from "../paths";
import { GEOGRAPHY_LAYERS } from "./places";

/**
 * The map's state in the address, in the War Room's own parameters so its links still open the same view. In the
 * address `layer` is the geography ("districts") and `lens` is what Whitehall calls the layer ("flip"); these
 * functions are the only place that has to know. The table is in specs/004-whitehall-map/spec.md.
 */
export interface MapDefaults { layer: string; geography: Geography }
export interface MapState {
  layer: string;
  geography: Geography;
  /** The place in focus, and the rest of a Shift-click selection. */
  selected: PlaceId | null;
  alsoSelected: PlaceId[];
  pastYear: number | null;
  censusMetric: string;
}
export type MapPatch = Partial<Pick<MapState, "layer" | "geography" | "pastYear" | "censusMetric">> & { select?: { place: PlaceId | null; additive?: boolean } };

const toGeography = (layer: MapLayer) => (Object.keys(GEOGRAPHY_LAYERS) as Geography[]).find((geography) => GEOGRAPHY_LAYERS[geography] === layer)!;

export function readMap(params: MonitorParams, search: URLSearchParams, defaults: MapDefaults): MapState {
  // Old links named the House by `mode=odds&ooffice=house`, and left out a default.
  const said = search.has("layer") || params.mode === "odds";
  const state = params.state && (params.state === "DC" || params.state in STATE_NAMES) ? params.state : null;
  const districts = state ? selectedDistricts(params).map((district) => `${state}-${district}`) : [];
  const focused = state && params.district ? `${state}-${params.district}` : districts[0];
  const places = params.counties.length ? params.counties : districts.length ? [focused!, ...districts.filter((place) => place !== focused)] : state ? [state] : [];
  return {
    layer: search.get("lens") || defaults.layer,
    geography: said ? toGeography(theaterLayer(params)) : defaults.geography,
    selected: places[0] ?? null,
    alsoSelected: places.slice(1),
    pastYear: params.pastYear,
    censusMetric: search.get("cmetric") || DEFAULT_CENSUS_METRIC,
  };
}

const SELECTION = ["state", "district", "districts", "counties", "contest"] as const;

function selectionOf(current: URLSearchParams, place: PlaceId | null, additive: boolean): Partial<Record<(typeof SELECTION)[number], string>> {
  const kind = place ? placeKind(place) : null;
  if (!place || !kind) return {};
  if (kind === "state") return { state: place };
  const state = kind === "county" ? stateFipsToPostal[place.slice(0, 2)] : place.slice(0, 2);
  // Places are added within one state: the panels beside the map describe one state at a time.
  const adding = additive && current.get("state") === state;
  if (kind === "county") {
    const counties = adding ? toggleItem((current.get("counties") ?? "").split(",").filter(Boolean), place) : [place];
    return { state, counties: counties.join(",") };
  }
  const focused = current.get("district");
  const before = adding ? (current.get("districts") ?? focused ?? "").split(",").filter(Boolean) : [];
  const patch = districtSelectionPatch(adding ? toggleItem(before, place.slice(3)) : [place.slice(3)], focused);
  return { state, district: patch.district ?? "", districts: patch.districts.join(",") };
}

/** The address after a change. Every other screen's parameters are left as they are. */
export function writeMap(current: URLSearchParams, patch: MapPatch, defaults: MapDefaults): URLSearchParams {
  const next = new URLSearchParams(current);
  const set = (key: string, value: string | null | undefined) => (value ? next.set(key, value) : next.delete(key));
  if (patch.layer !== undefined) set("lens", patch.layer === defaults.layer ? null : patch.layer);
  if (patch.geography !== undefined) {
    set("layer", patch.geography === defaults.geography ? null : GEOGRAPHY_LAYERS[patch.geography]);
    if (next.get("mode") === "odds") next.delete("mode");
    next.delete("ooffice");
  }
  if (patch.pastYear !== undefined) set("pyear", patch.pastYear === null ? null : String(patch.pastYear));
  if (patch.censusMetric !== undefined) set("cmetric", patch.censusMetric === DEFAULT_CENSUS_METRIC ? null : patch.censusMetric);
  if (patch.select) {
    const selection = selectionOf(current, patch.select.place, patch.select.additive ?? false);
    for (const key of SELECTION) set(key, selection[key]);
  }
  return next;
}
