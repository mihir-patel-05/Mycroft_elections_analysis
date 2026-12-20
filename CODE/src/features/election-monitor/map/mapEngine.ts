import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { FeatureCollection, Polygon, Position } from "geojson";
import type { StateFeature } from "./geo";
import { REDISTRICTED_STATES } from "./redistricting";

/**
 * The MapLibre set-up every map in the app shares: the monitor's and War Room's ElectionMap, and Whitehall's
 * MapCanvas. Both load lazily, so MapLibre lands in one chunk that is fetched once.
 */

// MapLibre 6 is ESM-only, and under a bundler it needs its worker's URL. Vite's
// `?worker&url` emits the worker as a self-contained same-origin asset.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

export const EMPTY_SHAPES: FeatureCollection<Polygon> = { type: "FeatureCollection", features: [] };

/** A flat, north-up map of the United States. Throws when the browser has no WebGL. */
export function createMap(options: maplibregl.MapOptions) {
  const map = new maplibregl.Map({
    minZoom: 1.5,
    maxZoom: 11,
    dragRotate: false,
    // Shift-click adds to the selection; box zoom would swallow Shift+mousedown.
    boxZoom: false,
    pitchWithRotate: false,
    touchPitch: false,
    ...options,
  });
  map.touchZoomRotate.disableRotation();
  return map;
}

/** Each state's largest polygon, so a label is placed once (not on every island) at its pole of inaccessibility. */
export function largestPart<F extends Pick<StateFeature, "geometry">>(item: F): F {
  if (item.geometry.type !== "MultiPolygon") return item;
  const area = (ring: Position[]) => Math.abs(ring.reduce((sum, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length];
    return sum + x * ny - nx * y;
  }, 0));
  const largest = item.geometry.coordinates.reduce((best, polygon) => (area(polygon[0]) > area(best[0]) ? polygon : best));
  return { ...item, geometry: { type: "Polygon", coordinates: largest } };
}

/** Diagonal stripes on a transparent tile, for a hatch layer's fill-pattern. Sizes are in CSS pixels. */
export function hatchImage(color = "#ffffff", width = 1.5, spacing = 8) {
  const ratio = Math.max(1, Math.round(window.devicePixelRatio || 1));
  const size = spacing * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.strokeStyle = color;
  context.lineWidth = width * ratio;
  // Three strokes so the stripes join across tile edges.
  for (const offset of [-size, 0, size]) {
    context.beginPath();
    context.moveTo(offset, size);
    context.lineTo(offset + size, 0);
    context.stroke();
  }
  return { image: context.getImageData(0, 0, size, size), ratio };
}

/**
 * The basemap's upright bold or medium face, for our own labels; its first symbol layer is often italic water names.
 * Null on the plain ground, which has no fonts.
 */
export function labelFont(map: maplibregl.Map): string[] | null {
  const style = map.getStyle();
  if (!style.glyphs) return null;
  const stacks = style.layers.map((item) => (item.type === "symbol" ? item.layout?.["text-font"] : undefined))
    .filter((font): font is string[] => Array.isArray(font) && font.every((part) => typeof part === "string"))
    .filter((font) => !font.some((part) => /italic/i.test(part)));
  return stacks.find((font) => font.some((part) => /bold|medium/i.test(part))) ?? stacks[0] ?? null;
}

/** Shapes in states that adopted a new map for 2026; their outlines are the 119th Congress lines. */
export const redistrictedFilter = (property: "state" | "code") => ["in", ["get", property], ["literal", [...REDISTRICTED_STATES]]];
