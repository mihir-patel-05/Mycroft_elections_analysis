import type { MonitorParams } from "@/features/election-monitor/useMonitorParams";
import type { OddsOffice } from "@/features/election-monitor/oddsMap";
import type { MapLayer } from "@/features/election-monitor/types";

/**
 * The map's chamber and geography from the monitor's parameters, so a monitor or War Room link opens the same view:
 * market leader is the monitor's `mode=odds`, by `ooffice`.
 */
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
