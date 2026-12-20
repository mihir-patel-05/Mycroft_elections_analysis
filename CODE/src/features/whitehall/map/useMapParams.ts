import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useMonitorParams } from "@/features/election-monitor/useMonitorParams";
import type { Geography, PlaceId } from "../api/types";
import { readMap, writeMap, type MapPatch } from "./mapParams";
import type { WhitehallMapProps } from "./types";

type MapProps = Required<Pick<WhitehallMapProps, "layer" | "onLayer" | "geography" | "onGeography" | "onSelect" | "alsoSelected" | "onPastYear" | "censusMetric" | "onCensusMetric">>
  & { selected: PlaceId | null; pastYear: number | null };

/**
 * The map's layer, geography and selection, kept in the address. Spread the answer into WhitehallMap:
 * `<WhitehallMap {...useMapParams({ layer: "results", geography: "state" })} />`. The arguments are this screen's
 * defaults, which are left out of the address. A screen that keeps its own selection passes its own `selected` after.
 */
export function useMapParams({ layer, geography }: { layer: string; geography: Geography }): MapProps {
  const [params] = useMonitorParams();
  const [search, setSearch] = useSearchParams();
  const state = useMemo(() => readMap(params, search, { layer, geography }), [params, search, layer, geography]);
  const write = useCallback((patch: MapPatch) => setSearch((current) => writeMap(current, patch, { layer, geography }), { replace: true }), [setSearch, layer, geography]);
  return useMemo(() => ({
    ...state,
    onLayer: (next) => write({ layer: next }),
    onGeography: (next) => write({ geography: next }),
    onSelect: (place, additive) => write({ select: { place, additive } }),
    onPastYear: (pastYear) => write({ pastYear }),
    onCensusMetric: (censusMetric) => write({ censusMetric }),
  }), [state, write]);
}
