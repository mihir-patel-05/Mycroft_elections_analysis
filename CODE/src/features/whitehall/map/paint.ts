import type { FillToken, LayerView, PlaceStyle } from "./types";
import type { PlaceId } from "../api/types";

/** What the canvas keeps for each place: MapLibre feature state. Changing it repaints without rebuilding a source. */
export interface PlaceState {
  /** `paper-2` sets a place we know nothing about apart from one whose polls are open: both have a dashed outline. */
  fill: FillToken | "paper-2";
  /** Paper-coloured stripes over the fill: leading, not called. */
  hatch: boolean;
  /** Grey stripes: nothing counted. */
  wait: boolean;
  /** Dashed outline: open or unknown. */
  dash: boolean;
  dot: boolean;
  edge: boolean;
}

export const toState = ({ fill, pattern, outline }: PlaceStyle): PlaceState => ({
  fill: pattern === "missing" ? "paper-2" : fill,
  hatch: pattern === "hatch",
  wait: pattern === "waiting",
  dash: pattern === "open" || pattern === "missing",
  dot: outline === "dotted",
  edge: outline === "ink",
});

const keyOf = ({ fill, pattern, outline }: PlaceStyle) => `${fill} ${pattern} ${outline ?? ""}`;

/**
 * The places whose look changed since `painted`, which it updates. A scrub usually changes a handful of 435, so
 * the rest are never sent to the map.
 */
export function changedStyles(places: readonly PlaceId[], view: Pick<LayerView, "styles" | "fallback">, painted: Map<PlaceId, string>): Array<[PlaceId, PlaceStyle]> {
  const changed: Array<[PlaceId, PlaceStyle]> = [];
  for (const place of places) {
    const style = view.styles.get(place) ?? view.fallback;
    const key = keyOf(style);
    if (painted.get(place) === key) continue;
    painted.set(place, key);
    changed.push([place, style]);
  }
  return changed;
}

/** WCAG relative luminance of "#rrggbb". */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const DARK_TEXT = "#121517";
export const LIGHT_TEXT = "#ffffff";
/** Whichever of dark and light text reads better on a fill. */
export const textOn = (fill: string) => {
  const value = luminance(fill);
  return (value + 0.05) / (luminance(DARK_TEXT) + 0.05) >= 1.05 / (value + 0.05) ? DARK_TEXT : LIGHT_TEXT;
};
