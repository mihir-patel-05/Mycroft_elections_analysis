import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { createMap, EMPTY_SHAPES, hatchImage, labelFont, largestPart, redistrictedFilter } from "./mapEngine";
import "./electionMap.css";
import type { MapLayer, Readiness } from "../types";
import {
  ALASKA_BOUNDS,
  featureBounds,
  GeometryMissingError,
  HAWAII_BOUNDS,
  loadCounties,
  loadDistricts,
  loadStates,
  LOWER_48_BOUNDS,
  type Bounds,
  type DistrictFeature,
  type StateFeature,
} from "./geo";
import { resolveMapStyle } from "./mapStyle";

export interface MapView {
  lat: number;
  lon: number;
  zoom: number;
}

export interface MapOverlay {
  /** Null while there is nothing to colour yet (loading); the map shows outlines only. */
  bins: Map<string, string> | null;
  colors: Record<string, string>;
  fallback: string;
  /** Keep the dashed outline on states that redrew for 2026, for an overlay about the 2026 races. */
  redistricting?: boolean;
  /** Feature codes drawn with white diagonal hatching over their colour (market odds: the seat would flip). */
  hatch?: Set<string>;
}

/** A state label drawn on the map ("MT\n93%"), in a colour that reads on its fill. */
export interface MapLabel {
  code: string;
  text: string;
  ink: string;
}

/** A state listed beside the map because it is too small to label (Kalshi's call-out column). */
export interface MapCallout extends MapLabel {
  /** CSS background: the state's fill colour, hatched when the map hatches it. */
  background: string;
}

export type MapTarget =
  | { kind: "state"; state: string }
  | { kind: "district"; state: string; district: string }
  | { kind: "county"; state: string; fips: string; name: string };

export interface ElectionMapProps {
  layer: MapLayer;
  readiness: Record<string, Readiness>;
  selectedState: string | null;
  /** The district in focus, which the camera frames. */
  selectedDistrict: string | null;
  /** Every selected district (two-digit codes) in the selected state. */
  selectedDistricts: string[];
  /** Selected counties (5-digit FIPS). */
  selectedCounties: string[];
  /** Initial camera from the URL; when absent the map frames the selection or the lower 48. */
  initialView: MapView | null;
  describe: (target: MapTarget) => { title: string; lines: string[] };
  onSelectState: (code: string) => void;
  /** `additive` is true for Shift-, Ctrl-, or Cmd-click, which adds to or removes from the selection. */
  onSelectDistrict: (state: string, district: string, additive: boolean) => void;
  onSelectCounty: (state: string, fips: string, additive: boolean) => void;
  onViewChange: (view: MapView) => void;
  /**
   * Colouring for the current `layer` (Past results, market odds): a colour bin per feature code,
   * each bin's colour, and the colour for codes with no bin. While set, readiness colours are
   * replaced; null returns the map to the 2026 view.
   */
  overlay?: MapOverlay | null;
  /** The map fills the window. Switching it keeps the same area in view, scaled to the new frame. */
  expanded?: boolean;
  /** State labels on the map; null hides them. Redrawn at most every two seconds as prices tick. */
  labels?: MapLabel[] | null;
  /** Small states listed beside the map; clicking one selects it. */
  callouts?: MapCallout[] | null;
  /** Line and selection colours, for a page with its own palette. Keys left out keep the default theme. */
  theme?: Partial<MapTheme>;
  /** The MapLibre map once its style has loaded, and null when it is removed, for overlays drawn over it. */
  onMap?: (map: MapLibreMap | null) => void;
}

/** The map's own colours. MapLibre paints on a canvas and cannot read CSS variables, so they are passed in. */
export interface MapTheme {
  /** Readiness "ready", the House district fill and outline, and the selection ring with no overlay. */
  primary: string;
  /** County fill and the selected county outline. */
  county: string;
  /** Readiness "partial" and the dashed outline of districts redrawn for 2026. */
  warning: string;
  /** Readiness "pending". */
  quiet: string;
  /** State outlines, and district outlines under an overlay. */
  line: string;
  /** County outlines. */
  soft: string;
  /** The selection ring with no overlay. */
  selection: string;
  /** The selection ring over an overlay's party colours. */
  overlaySelection: string;
  /** State outlines over an overlay on the states layer. */
  overlayLine: string;
}

// MapLibre paints on a canvas and cannot read CSS variables; these mirror the theme tokens.
const COLORS = { teal: "#5ce1c0", blue: "#6eb6ff", amber: "#f4c769", quiet: "#607089", line: "#3a4a63", soft: "#93a4bd" };
const DEFAULT_THEME: MapTheme = {
  primary: COLORS.teal, county: COLORS.blue, warning: COLORS.amber, quiet: COLORS.quiet, line: COLORS.line, soft: COLORS.soft,
  selection: COLORS.teal, overlaySelection: "#ffffff", overlayLine: "#0b0f16",
};
const readinessColor = (theme: MapTheme) => ["match", ["coalesce", ["feature-state", "readiness"], "pending"], "ready", theme.primary, "partial", theme.warning, theme.quiet];
const hovered = ["boolean", ["feature-state", "hover"], false];
const selectedState = ["boolean", ["feature-state", "selected"], false];
/** Overlay: every bin key to its colour; features with no bin (no shape match, nothing reported) get the fallback. */
const binColor = (colors: Record<string, string>, fallback: string) => ["match", ["coalesce", ["feature-state", "bin"], "none"], ...Object.entries(colors).flat(), fallback];
const overlayOpacity = ["case", selectedState, 0.96, hovered, 0.94, 0.82];
const DEFAULT_FILL = {
  states: ["case", selectedState, 0.34, hovered, 0.28, 0.16],
  counties: ["case", selectedState, 0.42, hovered, 0.3, 0.02],
  districts: ["case", selectedState, 0.42, hovered, 0.3, 0.06],
};
const INTERACTIVE = ["districts-fill", "counties-fill", "states-fill"] as const;
const LABEL_INTERVAL_MS = 2_000;
const hatchOpacity = ["case", ["boolean", ["feature-state", "hatch"], false], 0.55, 0];

const redrawn = redistrictedFilter("state");

type LayerStatus = "idle" | "loading" | "ready" | "missing" | "error";

export default function ElectionMap(props: ElectionMapProps) {
  const { layer, readiness, selectedState, selectedDistrict, selectedDistricts, selectedCounties, initialView, overlay = null, expanded = false, labels = null, callouts = null, theme: themeOverrides } = props;
  // Keyed on the values, so a caller passing a new object literal each render doesn't repaint the map.
  const themeKey = JSON.stringify(themeOverrides ?? {});
  const theme = useMemo<MapTheme>(() => ({ ...DEFAULT_THEME, ...(JSON.parse(themeKey) as Partial<MapTheme>) }), [themeKey]);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const overlayOn = overlay !== null;
  // An overlay with nothing to colour yet (loading, or House lines that don't match): outlines only.
  const overlayPainted = overlayOn && Boolean(overlay?.bins);
  const overlayColors = overlay?.colors ?? null;
  const overlayFallback = overlay?.fallback ?? null;
  const outdatedLines = !overlayOn || Boolean(overlay?.redistricting);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const statesRef = useRef<Map<string, StateFeature>>(new Map());
  const districtsRef = useRef<Map<string, DistrictFeature>>(new Map());
  const highlightedCounties = useRef<string[]>([]);
  const binsApplied = useRef<{ source: string; bins: Map<string, string> } | null>(null);
  const hatchApplied = useRef<{ source: string; codes: Set<string> } | null>(null);
  const labelShapes = useRef<StateFeature[]>([]);
  const latestLabels = useRef(labels);
  latestLabels.current = labels;
  const labelTimer = useRef<number | null>(null);
  const labelsDrawnAt = useRef(0);
  const callbacks = useRef(props);
  callbacks.current = props;
  const initialViewRef = useRef(initialView);
  const skipNextFit = useRef(Boolean(initialView));
  const lastFramed = useRef<string | null>(null);
  /** Container size as of the last paint, so a layout switch can compare old and new frames. */
  const frameSize = useRef<{ width: number; height: number } | null>(null);

  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "basemap-fallback" | "error" | "no-webgl">("loading");
  const [districtStatus, setDistrictStatus] = useState<LayerStatus>("idle");
  const [countyStatus, setCountyStatus] = useState<LayerStatus>("idle");
  const [tooltip, setTooltip] = useState<{ x: number; y: number; title: string; lines: string[] } | null>(null);

  // Create the map once.
  useEffect(() => {
    const controller = new AbortController();
    let map: MapLibreMap | null = null;
    let hoverKey: { source: string; id: string } | null = null;
    let resizeObserver: ResizeObserver | null = null;

    (async () => {
      const [{ style, isFallback }, states] = await Promise.all([resolveMapStyle(controller.signal), loadStates()]);
      if (controller.signal.aborted || !containerRef.current) return;
      statesRef.current = new Map(states.features.map((item) => [item.properties.code, item]));
      labelShapes.current = states.features.map(largestPart);

      const start = initialViewRef.current;
      try {
        map = createMap({
          container: containerRef.current,
          style,
          ...(start ? { center: [start.lon, start.lat] as [number, number], zoom: start.zoom } : { bounds: LOWER_48_BOUNDS, fitBoundsOptions: { padding: 24 } }),
          attributionControl: { compact: true },
        });
      } catch {
        setStatus("no-webgl");
        return;
      }
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      mapRef.current = map;
      resizeObserver = new ResizeObserver(([entry]) => {
        frameSize.current = { width: entry.contentRect.width, height: entry.contentRect.height };
      });
      resizeObserver.observe(containerRef.current);

      map.on("load", () => {
        if (!map) return;
        // Election overlays go under the basemap's labels so place names stay readable.
        const beforeId = map.getStyle().layers.find((item) => item.type === "symbol")?.id;
        map.addSource("states", { type: "geojson", data: states, promoteId: "code" });
        map.addSource("districts", { type: "geojson", data: EMPTY_SHAPES, promoteId: "code" });
        map.addSource("counties", { type: "geojson", data: EMPTY_SHAPES, promoteId: "fips" });

        const colors = themeRef.current;
        map.addLayer({ id: "states-fill", type: "fill", source: "states", paint: {
          "fill-color": readinessColor(colors) as never,
          "fill-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.34, hovered, 0.28, 0.16] as never,
        } }, beforeId);
        const hatch = hatchImage();
        if (hatch) map.addImage("overlay-hatch", hatch.image, { pixelRatio: hatch.ratio });
        map.addLayer({ id: "states-hatch", type: "fill", source: "states", layout: { visibility: "none" }, paint: {
          "fill-pattern": "overlay-hatch", "fill-opacity": hatchOpacity as never,
        } }, beforeId);
        map.addLayer({ id: "counties-fill", type: "fill", source: "counties", layout: { visibility: "none" }, paint: {
          "fill-color": colors.county, "fill-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.42, hovered, 0.3, 0.02] as never,
        } }, beforeId);
        map.addLayer({ id: "counties-line", type: "line", source: "counties", layout: { visibility: "none" }, paint: {
          "line-color": ["case", ["boolean", ["feature-state", "selected"], false], colors.county, colors.soft] as never,
          "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.95, 0.45] as never,
          "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.2, 8, 0.9] as never,
        } }, beforeId);
        map.addLayer({ id: "districts-fill", type: "fill", source: "districts", layout: { visibility: "none" }, paint: {
          "fill-color": colors.primary,
          "fill-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.42, hovered, 0.3, 0.06] as never,
        } }, beforeId);
        map.addLayer({ id: "districts-hatch", type: "fill", source: "districts", layout: { visibility: "none" }, paint: {
          "fill-pattern": "overlay-hatch", "fill-opacity": hatchOpacity as never,
        } }, beforeId);
        map.addLayer({ id: "districts-line", type: "line", source: "districts", layout: { visibility: "none" }, paint: {
          "line-color": colors.primary, "line-opacity": 0.7, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.4, 8, 1.4] as never,
        } }, beforeId);
        map.addLayer({ id: "districts-outdated-line", type: "line", source: "districts", layout: { visibility: "none" }, filter: redrawn as never, paint: {
          "line-color": colors.warning, "line-opacity": 0.85, "line-dasharray": [2, 2],
          "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 8, 1.6] as never,
        } }, beforeId);
        map.addLayer({ id: "states-line", type: "line", source: "states", paint: {
          "line-color": colors.line, "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.6, 7, 1.4] as never,
        } }, beforeId);
        map.addLayer({ id: "states-selected", type: "line", source: "states", filter: ["==", ["get", "code"], ""], paint: {
          "line-color": colors.selection, "line-width": 2.4,
        } }, beforeId);

        // Labels need the basemap's glyphs; the fallback style has none, so it shows colours only.
        const fontStack = labelFont(map);
        if (fontStack) {
          map.addSource("states-labels", { type: "geojson", data: EMPTY_SHAPES });
          map.addLayer({ id: "states-labels", type: "symbol", source: "states-labels", layout: {
            "text-field": ["get", "text"], "text-font": fontStack, "text-size": 12, "text-line-height": 1.25, "text-padding": 1,
          }, paint: { "text-color": ["get", "ink"] as never } });
        }

        setStatus(isFallback ? "basemap-fallback" : "ready");
        setReady(true);
        callbacks.current.onMap?.(map);
      });

      map.on("error", (event) => {
        // Tile and glyph failures are non-fatal; the overlays keep working.
        if (import.meta.env.DEV) console.warn("Map error", event.error);
      });

      const topFeature = (event: MapMouseEvent) => {
        if (!map) return undefined;
        const layers = INTERACTIVE.filter((id) => map!.getLayer(id) && map!.getLayoutProperty(id, "visibility") !== "none");
        return map.queryRenderedFeatures(event.point, { layers })[0];
      };
      const toTarget = (item: maplibregl.MapGeoJSONFeature): MapTarget => {
        const p = item.properties as Record<string, string>;
        if (item.layer.id === "districts-fill") return { kind: "district", state: p.state, district: p.district };
        if (item.layer.id === "counties-fill") return { kind: "county", state: p.state, fips: p.fips, name: p.name };
        return { kind: "state", state: p.code };
      };

      map.on("mousemove", (event) => {
        if (!map) return;
        const item = topFeature(event);
        const key = item ? { source: item.source, id: String(item.id) } : null;
        if (hoverKey && (!key || hoverKey.source !== key.source || hoverKey.id !== key.id)) {
          map.setFeatureState(hoverKey, { hover: false });
        }
        hoverKey = key;
        if (!item || !key) {
          map.getCanvas().style.cursor = "";
          setTooltip(null);
          return;
        }
        map.setFeatureState(key, { hover: true });
        map.getCanvas().style.cursor = "pointer";
        setTooltip({ x: event.point.x, y: event.point.y, ...callbacks.current.describe(toTarget(item)) });
      });
      map.on("mouseout", () => {
        if (map && hoverKey) map.setFeatureState(hoverKey, { hover: false });
        hoverKey = null;
        setTooltip(null);
      });
      map.on("click", (event) => {
        const item = topFeature(event);
        if (!item) return;
        const target = toTarget(item);
        const { shiftKey, ctrlKey, metaKey } = event.originalEvent;
        const additive = shiftKey || ctrlKey || metaKey;
        if (target.kind === "district") callbacks.current.onSelectDistrict(target.state, target.district, additive);
        else if (target.kind === "county") callbacks.current.onSelectCounty(target.state, target.fips, additive);
        else callbacks.current.onSelectState(target.state);
      });
      map.on("moveend", () => {
        if (!map) return;
        const center = map.getCenter();
        callbacks.current.onViewChange({
          lat: Number(center.lat.toFixed(4)),
          lon: Number(center.lng.toFixed(4)),
          zoom: Number(map.getZoom().toFixed(2)),
        });
      });
    })().catch((error) => {
      if (!controller.signal.aborted) {
        console.error("Election map failed to load", error);
        setStatus("error");
      }
    });

    return () => {
      controller.abort();
      resizeObserver?.disconnect();
      if (map) callbacks.current.onMap?.(null);
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  // Expanding or collapsing changes the frame's size before the next paint; scale the zoom with it
  // so the area in view stays the same instead of shrinking into a corner of a larger frame.
  const wasExpanded = useRef(expanded);
  useLayoutEffect(() => {
    if (wasExpanded.current === expanded) return;
    wasExpanded.current = expanded;
    const map = mapRef.current;
    const before = frameSize.current;
    const container = containerRef.current;
    if (!map || !container || !before?.width || !before.height) return;
    const after = container.getBoundingClientRect();
    const scale = Math.min(after.width / before.width, after.height / before.height);
    if (!(scale > 0) || !Number.isFinite(scale)) return;
    map.resize();
    map.jumpTo({ zoom: map.getZoom() + Math.log2(scale) });
  }, [expanded]);

  // Lazily load district and county geometry the first time their layer is opened.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (layer === "districts" && districtStatus === "idle") {
      setDistrictStatus("loading");
      loadDistricts()
        .then((data) => {
          districtsRef.current = new Map(data.features.map((item) => [item.properties.code, item as DistrictFeature]));
          (map.getSource("districts") as GeoJSONSource | undefined)?.setData(data);
          setDistrictStatus("ready");
        })
        .catch((error) => setDistrictStatus(error instanceof GeometryMissingError ? "missing" : "error"));
    }
    if (layer === "counties" && countyStatus === "idle") {
      setCountyStatus("loading");
      loadCounties()
        .then((data) => {
          (map.getSource("counties") as GeoJSONSource | undefined)?.setData(data);
          setCountyStatus("ready");
        })
        .catch(() => setCountyStatus("error"));
    }
  }, [layer, ready, districtStatus, countyStatus]);

  // Layer visibility, per-state filters, and the switch between readiness and overlay colours.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const show = (ids: string[], visible: boolean) => ids.forEach((id) => map.setLayoutProperty(id, "visibility", visible ? "visible" : "none"));
    show(["districts-fill", "districts-line"], layer === "districts");
    show(["states-hatch"], layer === "states" && overlayOn);
    show(["districts-hatch"], layer === "districts" && overlayOn);
    // The dashed "2026 lines differ" outline is about the 2026 races, not past results.
    show(["districts-outdated-line"], layer === "districts" && outdatedLines);
    show(["counties-fill", "counties-line"], layer === "counties");
    const fillColor = overlayColors && overlayFallback !== null ? binColor(overlayColors, overlayFallback) : null;
    map.setPaintProperty("states-fill", "fill-color", (fillColor && layer === "states" ? fillColor : readinessColor(theme)) as never);
    map.setPaintProperty("states-fill", "fill-opacity", (layer === "states"
      ? overlayOn ? (overlayPainted ? overlayOpacity : 0) : DEFAULT_FILL.states
      : overlayOn ? 0 : ["case", hovered, 0.12, 0.05]) as never);
    map.setPaintProperty("counties-fill", "fill-color", (fillColor ?? theme.county) as never);
    map.setPaintProperty("counties-fill", "fill-opacity", (overlayOn ? (overlayPainted ? overlayOpacity : 0) : DEFAULT_FILL.counties) as never);
    map.setPaintProperty("districts-fill", "fill-color", (fillColor ?? theme.primary) as never);
    map.setPaintProperty("districts-fill", "fill-opacity", (overlayOn ? (overlayPainted ? overlayOpacity : 0) : DEFAULT_FILL.districts) as never);
    // Party colours fill the shapes under an overlay, so outlines and the selection ring turn neutral.
    map.setPaintProperty("districts-line", "line-color", overlayOn ? theme.line : theme.primary);
    map.setPaintProperty("states-selected", "line-color", overlayOn ? theme.overlaySelection : theme.selection);
    map.setPaintProperty("states-line", "line-color", overlayOn && layer === "states" ? theme.overlayLine : theme.line);
    map.setPaintProperty("districts-outdated-line", "line-color", theme.warning);
    map.setPaintProperty("counties-line", "line-color", ["case", ["boolean", ["feature-state", "selected"], false], theme.county, theme.soft] as never);
    const stateFilter = selectedState ? ["==", ["get", "state"], selectedState] : null;
    for (const id of ["districts-fill", "districts-hatch", "counties-fill", "counties-line"]) map.setFilter(id, stateFilter as never);
    // Redistricted states get a dashed outline; line-dasharray cannot vary per feature.
    const both = (filter: unknown[]) => (stateFilter ? ["all", stateFilter, filter] : filter) as never;
    map.setFilter("districts-line", outdatedLines ? both(["!", redrawn]) : stateFilter as never);
    map.setFilter("districts-outdated-line", both(redrawn));
  }, [layer, ready, selectedState, overlayOn, overlayPainted, overlayColors, overlayFallback, outdatedLines, theme]);

  // Overlay colour bins, as feature state on the layer's source (over 3,000 counties). Live odds
  // change a few bins at a time, so only codes whose bin changed are touched.
  const bins = overlay?.bins ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const sourceReady = layer === "states" || (layer === "counties" ? countyStatus === "ready" : districtStatus === "ready");
    const next = bins && sourceReady ? bins : null;
    const applied = binsApplied.current;
    const previous = applied && next && applied.source === layer ? applied.bins : null;
    if (applied && !previous) for (const code of applied.bins.keys()) map.setFeatureState({ source: applied.source, id: code }, { bin: null });
    if (previous) for (const code of previous.keys()) if (!next!.has(code)) map.setFeatureState({ source: layer, id: code }, { bin: null });
    binsApplied.current = null;
    if (!next) return;
    for (const [code, bin] of next) if (previous?.get(code) !== bin) map.setFeatureState({ source: layer, id: code }, { bin });
    binsApplied.current = { source: layer, bins: next };
  }, [bins, layer, ready, countyStatus, districtStatus]);

  // Hatching, as feature state on the layer's source; only codes that gained or lost it are touched.
  const hatch = overlay?.hatch ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const sourceReady = layer === "states" || (layer === "counties" ? countyStatus === "ready" : districtStatus === "ready");
    const next = hatch && sourceReady ? hatch : new Set<string>();
    const applied = hatchApplied.current;
    if (applied) {
      for (const code of applied.codes) if (applied.source !== layer || !next.has(code)) map.setFeatureState({ source: applied.source, id: code }, { hatch: false });
    }
    const previous = applied?.source === layer ? applied.codes : null;
    for (const code of next) if (!previous?.has(code)) map.setFeatureState({ source: layer, id: code }, { hatch: true });
    hatchApplied.current = next.size > 0 ? { source: layer, codes: next } : null;
  }, [hatch, layer, ready, countyStatus, districtStatus]);

  // State labels. Prices tick about once a second, so the label source is rewritten at most every
  // LABEL_INTERVAL_MS, always with the newest labels; turning labels off clears them at once.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getSource("states-labels")) return;
    const draw = () => {
      labelTimer.current = null;
      labelsDrawnAt.current = Date.now();
      const byCode = new Map((latestLabels.current ?? []).map((item) => [item.code, item]));
      const features = labelShapes.current.flatMap((item) => {
        const label = byCode.get(item.properties.code);
        return label ? [{ ...item, properties: { ...item.properties, text: label.text, ink: label.ink } }] : [];
      });
      (map.getSource("states-labels") as GeoJSONSource).setData({ type: "FeatureCollection", features });
    };
    if (!labels) {
      if (labelTimer.current !== null) window.clearTimeout(labelTimer.current);
      draw();
      return;
    }
    if (labelTimer.current !== null) return;
    const wait = labelsDrawnAt.current + LABEL_INTERVAL_MS - Date.now();
    if (wait <= 0) draw();
    else labelTimer.current = window.setTimeout(draw, wait);
  }, [labels, ready]);
  useEffect(() => () => {
    if (labelTimer.current !== null) window.clearTimeout(labelTimer.current);
  }, []);

  // Readiness colouring.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const code of statesRef.current.keys()) {
      map.setFeatureState({ source: "states", id: code }, { readiness: readiness[code] ?? "pending" });
    }
  }, [readiness, ready]);

  // Selection highlight and camera.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const state = selectedState ? statesRef.current.get(selectedState) : undefined;
    for (const code of statesRef.current.keys()) map.setFeatureState({ source: "states", id: code }, { selected: code === selectedState });
    map.setFilter("states-selected", ["==", ["get", "code"], state ? selectedState : ""]);

    const districtCode = selectedState && selectedDistrict ? `${selectedState}-${selectedDistrict}` : null;
    const chosen = new Set(selectedState ? selectedDistricts.map((item) => `${selectedState}-${item}`) : []);
    for (const code of districtsRef.current.keys()) map.setFeatureState({ source: "districts", id: code }, { selected: chosen.has(code) });

    const district = districtCode && layer === "districts" ? districtsRef.current.get(districtCode) : undefined;
    const frameKey = district ? `d:${districtCode}` : state ? `s:${selectedState}` : "us";
    if (skipNextFit.current) {
      skipNextFit.current = false;
      lastFramed.current = frameKey;
      return;
    }
    if (lastFramed.current === frameKey) return;
    lastFramed.current = frameKey;
    const bounds = district ? featureBounds(district) : state ? featureBounds(state) : LOWER_48_BOUNDS;
    map.fitBounds(bounds, { padding: 36, maxZoom: district ? 9 : 7, duration: 900 });
  }, [selectedState, selectedDistrict, selectedDistricts, layer, ready, districtStatus]);

  // County selection highlight. Only the changed counties are touched; there are over 3,000.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || countyStatus !== "ready") return;
    for (const fips of highlightedCounties.current) map.setFeatureState({ source: "counties", id: fips }, { selected: false });
    for (const fips of selectedCounties) map.setFeatureState({ source: "counties", id: fips }, { selected: true });
    highlightedCounties.current = selectedCounties;
  }, [selectedCounties, ready, countyStatus]);

  const jump = (bounds: Bounds) => mapRef.current?.fitBounds(bounds, { padding: 24, duration: 900 });

  if (status === "no-webgl" || status === "error") {
    return (
      <div className="em-map-fallback" role="status">
        <strong>{status === "no-webgl" ? "Interactive map unavailable" : "Map failed to load"}</strong>
        <span>{status === "no-webgl" ? "Your browser could not start WebGL." : "Map data could not be loaded."} Use the Location selector to choose a state.</span>
      </div>
    );
  }

  const layerNotice = layer === "districts"
    ? districtStatus === "missing" ? `District boundaries unavailable${import.meta.env.DEV ? " (run npm run build:geo)" : ""}` : districtStatus === "error" ? "District boundaries failed to load" : districtStatus === "loading" ? "Loading district boundaries…" : null
    : layer === "counties"
      ? countyStatus === "error" ? "County boundaries failed to load" : countyStatus === "loading" ? "Loading county boundaries…" : null
      : null;

  return (
    <div className="em-map-frame">
      <div ref={containerRef} className="em-map" role="region" aria-label="Interactive map of the United States. Use the Location selector for keyboard access." />
      {status === "loading" && <div className="em-map-loading" aria-hidden="true" />}
      <div className="em-map-jumps" role="group" aria-label="Map view">
        <button type="button" onClick={() => jump(LOWER_48_BOUNDS)}>Lower 48</button>
        <button type="button" onClick={() => jump(ALASKA_BOUNDS)}>Alaska</button>
        <button type="button" onClick={() => jump(HAWAII_BOUNDS)}>Hawaii</button>
      </div>
      {callouts && callouts.length > 0 && (
        <ul className="em-map-callouts" aria-label="Small states">
          {callouts.map((item) => (
            <li key={item.code}>
              <button type="button" style={{ background: item.background, color: item.ink }} onClick={() => callbacks.current.onSelectState(item.code)}>
                <strong>{item.code}</strong>
                <span>{item.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="em-map-chips">
        {status === "basemap-fallback" && <span className="em-map-chip">Basemap unavailable · boundaries only</span>}
        {layerNotice && <span className="em-map-chip" role="status">{layerNotice}</span>}
      </div>
      {tooltip && (
        <div className="em-map-tooltip" style={{ left: tooltip.x, top: tooltip.y }} role="tooltip">
          <strong>{tooltip.title}</strong>
          {tooltip.lines.map((line) => <span key={line}>{line}</span>)}
        </div>
      )}
    </div>
  );
}

