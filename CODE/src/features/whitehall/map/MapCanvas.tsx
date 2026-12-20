import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GeoJSONSource, LngLatBoundsLike, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { ALASKA_BOUNDS, featureBounds, HAWAII_BOUNDS, loadCounties, loadDistricts, loadStates, LOWER_48_BOUNDS, type Bounds } from "@/features/election-monitor/map/geo";
import { createMap, EMPTY_SHAPES, hatchImage, labelFont, largestPart, redistrictedFilter } from "@/features/election-monitor/map/mapEngine";
import { DEFAULT_MAP_STYLE_URL, LIGHT_MAP_STYLE_URL, plainStyle, quietStyle, resolveMapStyle } from "@/features/election-monitor/map/mapStyle";
import type { Geography, PlaceId } from "../api/types";
import { placeKind } from "../paths";
import { readTokens, type Theme } from "../theme";
import { changedStyles, DARK_TEXT, LIGHT_TEXT, textOn, toState, type PlaceState } from "./paint";
import type { FillToken, LayerView, MapCamera } from "./types";

/**
 * Whitehall's MapLibre canvas, and the only file in Whitehall that touches the library. Loaded lazily.
 *
 * Shapes are sent to the worker once. What a place looks like is feature state, so a new layer or a new moment of
 * the replay only restyles the places that changed: no source, filter or paint rule is touched.
 */
export type ShapeState = "loading" | "ready" | "failed" | "no-webgl";
export interface MapControls {
  zoom: (by: 1 | -1) => void;
  reset: () => void;
  jump: (to: "48" | "AK" | "HI") => void;
  retry: () => void;
}
export interface MapCanvasProps {
  theme: Theme;
  geography: Geography;
  view: LayerView | null;
  /** Places ringed in the highlighter, the selected one first. */
  rings: PlaceId[];
  /** The markers' text, by place. */
  tags: Array<{ place: PlaceId; text: string }>;
  focus: PlaceId | null;
  camera: MapCamera | null;
  label: string;
  describedBy: string;
  onPick: (place: PlaceId, additive: boolean) => void;
  onHover: (place: PlaceId | null, x: number, y: number) => void;
  /** A camera once someone has moved the map; null when it is reset. */
  onCamera: (camera: MapCamera | null) => void;
  onControls: (controls: MapControls) => void;
  onState: (state: { shapes: ShapeState; basemap: boolean }) => void;
}

const FILLS: FillToken[] = ["dem", "rep", "oth", "d1", "d2", "d3", "r1", "r2", "r3", "zero", "q1", "q2", "q3", "q4", "q5", "g1", "g2", "g3", "g4", "g5", "ink", "paper"];
const PAINTED = [...FILLS, "paper-2"] as const;
const TOKENS = [...PAINTED, "ink-2", "ink-3", "hair", "mark", "hatch"] as const;
/** While a layer loads, no colours: the last layer's would be read as this one's. */
const BLANK: Pick<LayerView, "styles" | "fallback"> = { styles: new Map(), fallback: { fill: "paper", pattern: "none" } };
const GEOGRAPHIES: Geography[] = ["county", "district", "state"];
const ID_OF: Record<Geography, string> = { state: "code", district: "code", county: "fips" };
const LOADERS = { state: loadStates, district: loadDistricts, county: loadCounties };
const JUMPS: Record<"48" | "AK" | "HI", Bounds> = { "48": LOWER_48_BOUNDS, AK: ALASKA_BOUNDS, HI: HAWAII_BOUNDS };

type Shape = Awaited<ReturnType<typeof loadStates>>["features"][number];
interface Shapes { places: PlaceId[]; byPlace: Map<PlaceId, Shape> }
const shapeCache = new Map<Geography, Shapes>();
async function loadShapes(geography: Geography) {
  const cached = shapeCache.get(geography);
  if (cached) return cached;
  const features = (await LOADERS[geography]()).features as unknown as Shape[];
  const byPlace = new Map(features.map((item) => [(item.properties as unknown as Record<string, string>)[ID_OF[geography]], item]));
  const shapes = { places: [...byPlace.keys()], byPlace };
  shapeCache.set(geography, shapes);
  return shapes;
}
const shapeOf = (place: PlaceId) => {
  const kind = placeKind(place);
  return kind ? shapeCache.get(kind)?.byPlace.get(place) : undefined;
};

const on = (key: keyof PlaceState | "hover", shown: number, hidden = 0) => ["case", ["boolean", ["feature-state", key], false], shown, hidden];
const byZoom = (...stops: number[]) => ["interpolate", ["linear"], ["zoom"], ...stops] as never;

interface Drawn { map: MapLibreMap; colors: Record<(typeof TOKENS)[number], string>; painted: Record<Geography, Map<PlaceId, string>>; loaded: Set<Geography>; labelled: boolean }

function addLayers({ map, colors }: Drawn) {
  const stripes = { hatch: hatchImage(colors.paper, 2.5, 7), wait: hatchImage(colors.hatch, 1.5, 7) };
  for (const [id, picture] of Object.entries(stripes)) if (picture) map.addImage(id, picture.image, { pixelRatio: picture.ratio });
  const cities = map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
  const fillColor = ["match", ["to-string", ["feature-state", "fill"]], ...PAINTED.flatMap((token) => [token, colors[token]]), colors.paper] as never;

  for (const geography of GEOGRAPHIES) {
    const source = geography;
    map.addSource(source, { type: "geojson", data: EMPTY_SHAPES, promoteId: ID_OF[geography] });
    const layout = { visibility: "none" } as const;
    map.addLayer({ id: `${source}-fill`, type: "fill", source, layout, paint: { "fill-color": fillColor } }, cities);
    for (const key of ["hatch", "wait"] as const) {
      map.addLayer({ id: `${source}-${key}`, type: "fill", source, layout, paint: { "fill-pattern": key, "fill-opacity": on(key, 1) as never } }, cities);
    }
    map.addLayer({ id: `${source}-line`, type: "line", source, layout, paint: { "line-color": colors.hair, "line-width": geography === "county" ? byZoom(3, 0.2, 8, 1) : byZoom(3, 0.5, 8, 1.5) } }, cities);
    map.addLayer({ id: `${source}-dash`, type: "line", source, layout, paint: { "line-color": colors["ink-2"], "line-width": byZoom(3, 1.2, 8, 2), "line-dasharray": [3, 2], "line-opacity": on("dash", 1) as never } }, cities);
    map.addLayer({ id: `${source}-dot`, type: "line", source, layout: { ...layout, "line-cap": "round" }, paint: { "line-color": colors["ink-2"], "line-width": byZoom(3, 1.2, 8, 2.2), "line-dasharray": [0, 3], "line-opacity": on("dot", 1) as never } }, cities);
  }
  // Over districts and counties: which state they are in, and which states redrew their districts.
  map.addLayer({ id: "state-edges", type: "line", source: "state", layout: { visibility: "none" }, paint: { "line-color": colors["ink-3"], "line-width": byZoom(3, 0.7, 8, 1.6) } }, cities);
  map.addLayer({ id: "redrawn", type: "line", source: "state", layout: { visibility: "none" }, filter: redistrictedFilter("code") as never, paint: { "line-color": colors.ink, "line-width": byZoom(3, 1.4, 8, 2.6), "line-dasharray": [3, 2] } }, cities);
  for (const geography of GEOGRAPHIES) {
    map.addLayer({ id: `${geography}-edge`, type: "line", source: geography, layout: { visibility: "none" }, paint: { "line-color": colors.ink, "line-width": byZoom(3, 1.6, 8, 2.6), "line-opacity": ["max", on("edge", 1), on("hover", 1)] as never } }, cities);
  }
  map.addSource("rings", { type: "geojson", data: EMPTY_SHAPES });
  map.addLayer({ id: "ring-ink", type: "line", source: "rings", layout: { "line-join": "round" }, paint: { "line-color": colors.ink, "line-width": byZoom(3, 3.5, 6, 5.5) } }, cities);
  map.addLayer({ id: "ring-mark", type: "line", source: "rings", layout: { "line-join": "round" }, paint: { "line-color": colors.mark, "line-width": byZoom(3, 1.8, 6, 3) } }, cities);

  const font = labelFont(map);
  if (!font) return false;
  // Codes on a solid fill take the text colour that reads on it; on stripes or paper they take a halo.
  const textColor = ["match", ["to-string", ["feature-state", "text"]], "light", LIGHT_TEXT, "dark", DARK_TEXT, colors.ink] as never;
  const textHalo = { "text-halo-color": colors.paper, "text-halo-width": ["case", ["==", ["to-string", ["feature-state", "text"]], ""], 1.6, 0] as never };
  for (const geography of GEOGRAPHIES) {
    map.addSource(`${geography}-names`, { type: "geojson", data: EMPTY_SHAPES, promoteId: "place" });
    map.addLayer({
      id: `${geography}-names`, type: "symbol", source: `${geography}-names`,
      minzoom: geography === "state" ? 0 : geography === "district" ? 5.5 : 7,
      layout: { visibility: "none", "text-field": ["get", "text"], "text-font": font, "text-size": geography === "state" ? byZoom(3, 10, 6, 13) : 11, "text-padding": 1, "text-max-width": 7 },
      paint: { "text-color": textColor, ...textHalo },
    });
  }
  return true;
}

const shortName = (geography: Geography, place: PlaceId, shape: Shape) => {
  if (geography === "county") return shape.properties.name.replace(/ (County|Parish)$/, "");
  if (geography === "state") return place;
  return place.endsWith("-00") ? "AL" : String(Number(place.slice(3)));
};
function nameShapes(geography: Geography, shapes: Shapes, tags?: ReadonlyMap<PlaceId, string>) {
  const features = [...shapes.byPlace].map(([place, shape]) => {
    const tag = tags?.get(place);
    return { type: "Feature" as const, geometry: largestPart(shape).geometry, properties: { place, text: `${shortName(geography, place, shape)}${tag ? `\n${tag}` : ""}` } };
  });
  return { type: "FeatureCollection" as const, features };
}

export default function MapCanvas(props: MapCanvasProps) {
  const { theme, geography, view, rings, tags, focus, label, describedBy } = props;
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [shapesReady, setShapesReady] = useState(0);
  /** The view to come back to when the theme changes and the map is rebuilt. */
  const camera = useRef(props.camera);
  const basemap = useRef(true);
  const markers = useRef(new Map<PlaceId, HTMLSpanElement>());

  useEffect(() => {
    const abort = new AbortController();
    let map: MapLibreMap | undefined;
    let sized: ResizeObserver | undefined;
    const state = (shapes: ShapeState) => latest.current.onState({ shapes, basemap: basemap.current });
    state("loading");
    void (async () => {
      const url = theme === "dark" ? DEFAULT_MAP_STYLE_URL : LIGHT_MAP_STYLE_URL;
      const resolved = await resolveMapStyle(abort.signal, url, plainStyle("#000")).catch(() => null);
      if (!resolved || abort.signal.aborted || !box.current) return;
      // Read here, after the wait, so a theme switch has already reached <html>.
      const colors = readTokens(TOKENS);
      basemap.current = !resolved.isFallback;
      const start = camera.current;
      const first = latest.current.focus;
      const firstKind = first ? placeKind(first) : null;
      if (firstKind) await loadShapes(firstKind).catch(() => undefined);
      if (abort.signal.aborted) return;
      try {
        map = createMap({
          container: box.current,
          style: resolved.isFallback ? plainStyle(colors["paper"]) : quietStyle(resolved.style, colors["ink-2"], colors.paper),
          ...(start ? { center: [start.lon, start.lat] as [number, number], zoom: start.zoom } : { bounds: boundsOf(first), fitBoundsOptions: { padding: padding(box.current), maxZoom: 9 } }),
          attributionControl: false,
          cooperativeGestures: true,
          locale: {
            "CooperativeGesturesHandler.WindowsHelpText": "Hold Ctrl and scroll to zoom the map",
            "CooperativeGesturesHandler.MacHelpText": "Hold ⌘ and scroll to zoom the map",
            "CooperativeGesturesHandler.MobileHelpText": "Use two fingers to move the map",
          },
        });
      } catch {
        state("no-webgl");
        return;
      }
      const made = map;
      made.keyboard.disableRotation();
      // Failed tiles and fonts leave the plain ground; the shapes and the text under the map still work.
      made.on("error", (event) => { if (import.meta.env.DEV) console.debug("Basemap:", event.error?.message); });
      sized = new ResizeObserver(() => made.resize());
      sized.observe(box.current);
      made.once("style.load", () => {
        const next: Drawn = { map: made, colors, painted: { state: new Map(), district: new Map(), county: new Map() }, loaded: new Set(), labelled: false };
        next.labelled = addLayers(next);
        listen(made);
        setDrawn(next);
      });
    })();

    function listen(made: MapLibreMap) {
      let hovered: { source: Geography; id: PlaceId } | null = null;
      const hover = (next: typeof hovered) => {
        if (next?.id === hovered?.id) return;
        if (hovered) made.setFeatureState(hovered, { hover: false });
        if (next) made.setFeatureState(next, { hover: true });
        hovered = next;
        made.getCanvas().style.cursor = next ? "pointer" : "";
      };
      const placeAt = (event: MapMouseEvent): PlaceId | null => {
        const kind = latest.current.geography;
        const [hit] = made.queryRenderedFeatures(event.point, { layers: [`${kind}-fill`] });
        return hit ? String(hit.properties[ID_OF[kind]]) : null;
      };
      made.on("mousemove", (event) => {
        const place = made.isMoving() ? null : placeAt(event);
        hover(place ? { source: latest.current.geography, id: place } : null);
        latest.current.onHover(place, event.point.x, event.point.y);
      });
      const leave = () => { hover(null); latest.current.onHover(null, 0, 0); };
      made.on("mouseout", leave);
      made.on("movestart", leave);
      made.on("click", (event) => {
        const place = placeAt(event);
        if (place) latest.current.onPick(place, event.originalEvent.shiftKey);
      });
      made.on("move", placeMarkers);
      made.on("moveend", (event) => {
        // Only a person's own move is worth keeping; a resize or an opening view is not.
        if (!(event as { originalEvent?: Event }).originalEvent && !byButton) return;
        byButton = false;
        const { lat, lng } = made.getCenter();
        camera.current = { lat: Number(lat.toFixed(3)), lon: Number(lng.toFixed(3)), zoom: Number(made.getZoom().toFixed(2)) };
        latest.current.onCamera(camera.current);
      });
      let byButton = false;
      latest.current.onControls({
        zoom: (by) => { byButton = true; made[by > 0 ? "zoomIn" : "zoomOut"](); },
        jump: (to) => { byButton = true; made.fitBounds(JUMPS[to], { padding: padding(made.getContainer()) }); },
        reset: () => {
          camera.current = null;
          latest.current.onCamera(null);
          made.fitBounds(boundsOf(latest.current.focus), { padding: padding(made.getContainer()), maxZoom: 9 });
        },
        retry: () => setAttempt((value) => value + 1),
      });
    }
    function placeMarkers() {
      if (!map) return;
      const { clientWidth: width } = map.getContainer();
      for (const [place, element] of markers.current) {
        const shape = shapeOf(place);
        element.hidden = !shape;
        if (!shape) continue;
        const [[west], [east, north]] = featureBounds(shape);
        const { x, y } = map.project([(west + east) / 2, north]);
        const half = element.offsetWidth / 2 + 4;
        // Kept inside the frame's sides, and above the shape unless that is off the top.
        element.style.transform = `translate(${Math.min(Math.max(x, half), width - half) - element.offsetWidth / 2}px, ${Math.max(y - element.offsetHeight - 6, 4)}px)`;
        element.style.visibility = x < -20 || x > width + 20 || y > map.getContainer().clientHeight ? "hidden" : "visible";
      }
    }
    placeMarkersRef.current = placeMarkers;

    return () => {
      abort.abort();
      sized?.disconnect();
      setDrawn(null);
      map?.remove();
    };
  }, [theme, attempt]);
  const placeMarkersRef = useRef<() => void>(() => undefined);

  // The shapes on show, loaded the first time they are needed. States are always there, for their edges and codes.
  useEffect(() => {
    if (!drawn) return;
    let stale = false;
    const { map, loaded, labelled } = drawn;
    const needed = [...new Set<Geography>([geography, "state", ...rings.map((place) => placeKind(place)).filter((kind): kind is Geography => kind !== null)])];
    const state = (shapes: ShapeState) => latest.current.onState({ shapes, basemap: basemap.current });
    if (!loaded.has(geography)) state("loading");
    void Promise.all(needed.map(async (kind) => {
      const shapes = await loadShapes(kind);
      if (stale || loaded.has(kind)) return;
      loaded.add(kind);
      map.getSource<GeoJSONSource>(kind)?.setData({ type: "FeatureCollection", features: [...shapes.byPlace.values()] });
      if (labelled && kind !== "state") map.getSource<GeoJSONSource>(`${kind}-names`)?.setData(nameShapes(kind, shapes));
    })).then(() => {
      if (stale) return;
      state("ready");
      setShapesReady((value) => value + 1);
    }, () => { if (!stale) state("failed"); });
    return () => { stale = true; };
  }, [drawn, geography, rings]);

  useEffect(() => {
    if (!drawn) return;
    const { map, labelled } = drawn;
    const show = (id: string, shown: boolean) => map.setLayoutProperty(id, "visibility", shown ? "visible" : "none");
    for (const kind of GEOGRAPHIES) {
      for (const part of ["fill", "hatch", "wait", "line", "dash", "dot", "edge"]) show(`${kind}-${part}`, kind === geography);
      if (labelled) show(`${kind}-names`, kind === geography || kind === "state");
    }
    show("state-edges", geography !== "state");
    // Once districts or counties are named, the state codes would sit on top of them.
    if (labelled) map.setLayerZoomRange("state-names", 0, geography === "state" ? 24 : geography === "district" ? 5.5 : 6.5);
  }, [drawn, geography]);

  const redrawn = Boolean(view?.redrawn);
  useEffect(() => { drawn?.map.setLayoutProperty("redrawn", "visibility", redrawn ? "visible" : "none"); }, [drawn, redrawn]);

  // The colours. This is the part a scrub runs.
  useEffect(() => {
    const shapes = shapeCache.get(geography);
    if (!drawn || !shapes || !drawn.loaded.has(geography)) return;
    const { map, colors, painted, labelled } = drawn;
    for (const [place, style] of changedStyles(shapes.places, view ?? BLANK, painted[geography])) {
      map.setFeatureState({ source: geography, id: place }, toState(style));
      if (labelled) map.setFeatureState({ source: `${geography}-names`, id: place }, { text: style.pattern === "solid" ? (textOn(colors[style.fill]) === LIGHT_TEXT ? "light" : "dark") : "" });
    }
  }, [drawn, view, geography, shapesReady]);

  // State codes, with a price under each on Market leader. Sent again only when the words change.
  const stateTags = geography === "state" ? view?.tags : undefined;
  const stateTagText = stateTags ? [...stateTags].join(" ") : "";
  useEffect(() => {
    const shapes = shapeCache.get("state");
    if (!drawn?.labelled || !shapes || !drawn.loaded.has("state")) return;
    drawn.map.getSource<GeoJSONSource>("state-names")?.setData(nameShapes("state", shapes, stateTags));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stateTagText stands for stateTags, which is a new Map each moment.
  }, [drawn, stateTagText, shapesReady]);
  // On another geography the state codes sit on colours that are not theirs, so they go back to ink with a halo.
  useEffect(() => {
    if (!drawn?.labelled || geography === "state") return;
    drawn.map.removeFeatureState({ source: "state-names" });
    drawn.painted.state.clear();
  }, [drawn, geography]);

  useEffect(() => {
    if (!drawn) return;
    const shapes = rings.map(shapeOf).filter((shape): shape is Shape => Boolean(shape));
    drawn.map.getSource<GeoJSONSource>("rings")?.setData({ type: "FeatureCollection", features: shapes });
    placeMarkersRef.current();
  }, [drawn, rings, tags, shapesReady]);

  // A place picked from the list may be off the map: bring it into view.
  const [selected] = rings;
  useEffect(() => {
    const shape = selected ? shapeOf(selected) : undefined;
    if (!drawn || !shape) return;
    const { map } = drawn;
    const [[west, south], [east, north]] = featureBounds(shape);
    const view = map.getBounds();
    const inView = west < view.getEast() && east > view.getWest() && south < view.getNorth() && north > view.getSouth();
    if (!inView) map.fitBounds([[west, south], [east, north]], { padding: padding(map.getContainer()) * 3, maxZoom: 7 });
  }, [drawn, selected, shapesReady]);

  const firstFocus = useRef(focus);
  useEffect(() => {
    if (!drawn || firstFocus.current === focus) return;
    firstFocus.current = focus;
    camera.current = null;
    const kind = focus ? placeKind(focus) : null;
    void (kind ? loadShapes(kind).catch(() => undefined) : Promise.resolve()).then(() => {
      if (drawn.map.getContainer().isConnected) drawn.map.fitBounds(boundsOf(focus), { padding: padding(drawn.map.getContainer()), maxZoom: 9 });
    });
  }, [drawn, focus]);

  useEffect(() => {
    const canvas = drawn?.map.getCanvas();
    canvas?.setAttribute("aria-label", label);
    canvas?.setAttribute("aria-describedby", describedBy);
  }, [drawn, label, describedBy]);

  return (
    <>
      <div ref={box} className="mp-canvas" />
      <div className="mp-marks" aria-hidden="true">
        {tags.map(({ place, text }) => (
          <span key={place} className="chip mk" hidden ref={(element) => { if (element) markers.current.set(place, element); else markers.current.delete(place); }}>{text}</span>
        ))}
      </div>
    </>
  );
}

const padding = (frame: HTMLElement) => (frame.clientWidth < 500 ? 10 : 24);
function boundsOf(place: PlaceId | null): LngLatBoundsLike {
  const shape = place ? shapeOf(place) : undefined;
  return shape ? featureBounds(shape) : LOWER_48_BOUNDS;
}
