import type { MonitorParams } from "@/features/election-monitor/useMonitorParams";
import type { OddsOffice } from "@/features/election-monitor/oddsMap";
import type { MapLayer } from "@/features/election-monitor/types";
import { costOfLivingEnabled, liveResultsEnabled } from "@/lib/featureFlags";

/**
 * The Command map reads the monitor's parameters, so a monitor link opens the same view with only the path
 * changed. Market leader is the monitor's `mode=odds`, by `ooffice`. Seat holder and flip watch are our own
 * lenses on that same map, in `lens`, which the monitor ignores.
 */
export type Lens = "results" | "leader" | "holder" | "flip" | "past" | "census" | "tariff";
export const LENSES: Array<{ id: Lens; label: string; senate: string; house: string; counties?: string }> = [
  ...(liveResultsEnabled ? [{ id: "results" as const, label: "Results", senate: "2026 Senate count · called or leading", house: "2026 House count · called or leading" }] : []),
  { id: "leader", label: "Market leader", senate: "Market leader by state", house: "Market leader by district" },
  { id: "holder", label: "Seat holder", senate: "Who holds the seat today", house: "Who holds the seat today" },
  { id: "flip", label: "Flip watch", senate: "Flip watch · leader vs holder", house: "Flip watch · leader vs holder" },
  { id: "past", label: "Past results", senate: "Presidential result by state", house: "2024 House result by district", counties: "Presidential result by county" },
  { id: "census", label: "Census", senate: "Census profile by state", house: "Census profile by district", counties: "Census profile by county" },
  ...(costOfLivingEnabled ? [{ id: "tariff" as const, label: "Tariff exposure", senate: "Tariff exposure score by state", house: "Tariff exposure is by state" }] : []),
];
/** Lenses drawn on the states layer only. */
export const STATE_ONLY_LENSES: Lens[] = ["tariff"];
/** Lenses that colour counties; the market lenses have no county races. */
export const COUNTY_LENSES: Lens[] = ["past", "census"];
const LENS_IDS = LENSES.map((item) => item.id);

/** The lens a map opens on: the count, or the market leader in a build without results. */
export const DEFAULT_LENS: Lens = liveResultsEnabled ? "results" : "leader";

export function readLens(search: URLSearchParams): Lens {
  const value = search.get("lens");
  return LENS_IDS.includes(value as Lens) ? (value as Lens) : DEFAULT_LENS;
}

type TheaterParams = Pick<MonitorParams, "mode" | "oddsOffice" | "layer">;

/** The chamber on the map: `ooffice` in market-odds mode, as on the monitor; otherwise districts mean the House. */
export function theaterOffice(params: TheaterParams): OddsOffice {
  if (params.mode === "odds") return params.oddsOffice;
  return params.layer === "districts" ? "house" : "senate";
}

/** States for the Senate, districts for the House, or counties when asked for. */
export function theaterLayer(params: TheaterParams): MapLayer {
  if (params.layer === "counties") return "counties";
  return theaterOffice(params) === "house" ? "districts" : "states";
}

/** The parameters for a layer button. States and districts also pick the chamber, so the monitor agrees. */
export function layerPatch(layer: MapLayer): Partial<MonitorParams> {
  if (layer === "counties") return { layer, mode: "odds" };
  return { layer, mode: "odds", oddsOffice: layer === "districts" ? "house" : "senate" };
}

/** The query string for a lens button. */
export function lensSearch(current: URLSearchParams, lens: Lens) {
  const next = new URLSearchParams(current);
  if (lens === DEFAULT_LENS) next.delete("lens");
  else next.set("lens", lens);
  next.set("mode", "odds");
  return next;
}
