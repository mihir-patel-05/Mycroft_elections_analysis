import { useEffect, useMemo, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MapTheme } from "@/features/election-monitor/map/ElectionMap";
import { readTokens, useTheme } from "@/features/whitehall/theme";

/**
 * Whitehall's tokens as the plain colours the map needs: MapLibre paints on a canvas and cannot read CSS variables.
 * The old monitor keeps its own palettes (oddsMap.ts, pastResults.ts, censusMap.ts); the bins are the same.
 */
const TOKENS = ["paper", "paper-2", "ink", "ink-2", "ink-3", "hair", "zero", "dem", "rep", "oth", "d1", "d2", "d3", "r1", "r2", "r3", "q1", "q2", "q3", "q4", "q5"] as const;
export type MapTokens = Record<(typeof TOKENS)[number], string>;

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** `steps` colours spread evenly along the given ones, first and last included. Colours are #rrggbb. */
export function ramp(colors: readonly string[], steps: number): string[] {
  return Array.from({ length: steps }, (_, step) => {
    const at = (step / (steps - 1)) * (colors.length - 1);
    const from = Math.min(Math.floor(at), colors.length - 2);
    const [a, b] = [channels(colors[from]), channels(colors[from + 1])];
    return `#${a.map((value, i) => Math.round(value + (b[i] - value) * (at - from)).toString(16).padStart(2, "0")).join("")}`;
  });
}

const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

/** One ramp per party, weakest first unless reversed, keyed `D0`, `R0`, `O0` and up. */
function partyBins(tokens: MapTokens, steps: number, reversed = false): Record<string, string> {
  const ramps = { D: [tokens.d1, tokens.d2, tokens.d3], R: [tokens.r1, tokens.r2, tokens.r3], O: [tokens.q2, tokens.oth, tokens.q4] };
  return Object.fromEntries(Object.entries(ramps).flatMap(([party, colors]) => ramp(reversed ? [...colors].reverse() : colors, steps).map((color, i) => [`${party}${i}`, color])));
}
const keyed = (prefix: string, colors: string[]) => Object.fromEntries(colors.map((color, i) => [`${prefix}${i}`, color]));

/** Every bin of every lens, and the fills for "no race here" and "no figure". */
export function mapColors(tokens: MapTokens) {
  const four = partyBins(tokens, 4);
  const noRace = tokens.paper;
  const noFigure = tokens["paper-2"];
  return {
    theme: {
      primary: tokens["ink-2"], county: tokens["ink-2"], warning: tokens["ink-2"], quiet: tokens.zero, line: tokens["ink-3"], soft: tokens["ink-3"],
      selection: tokens.ink, overlaySelection: tokens.ink, overlayLine: tokens["ink-3"],
    } satisfies MapTheme,
    odds: { ...four, even: tokens.q2, no_price: tokens.zero, no_market: noFigure, no_race: noRace } as Record<string, string>,
    results: { ...four, ...Object.fromEntries(["D", "R", "O"].map((party) => [`${party}-call`, four[`${party}3`]])), no_votes: tokens.zero, no_result: noFigure } as Record<string, string>,
    past: { ...partyBins(tokens, 5), no_race: noRace, unopposed: tokens.q2, not_reported: noFigure, not_comparable: noFigure, no_shift: tokens.zero, tie: tokens.zero } as Record<string, string>,
    // The simulator numbers its bins the other way round (model.ts): D0 is Safe, D4 is Lean.
    simulator: { ...partyBins(tokens, 5, true), tossup: tokens.q2, no_race: tokens.zero, not_reported: tokens.zero } as Record<string, string>,
    census: keyed("c", ramp([tokens.q1, tokens.q3, tokens.q5], 6)),
    exposure: keyed("T", [tokens.q1, tokens.q2, tokens.q3, tokens.q4, tokens.q5]),
    holder: {
      D: tokens.d3, "D-open": tokens.d1, R: tokens.r3, "R-open": tokens.r1, O: tokens.oth, "O-open": tokens.q2, unknown: noFigure, no_race: noRace,
    } as Record<string, string>,
    flip: { flip: tokens.q4, close: tokens.q2, safe: tokens.zero, unpriced: noFigure, no_race: noRace } as Record<string, string>,
    noRace,
    noFigure,
    /** Ink or paper, whichever reads better on a fill. */
    textOn: (fill: string) => (contrast(fill, tokens.ink) >= contrast(fill, tokens.paper) ? tokens.ink : tokens.paper),
    tokens,
  };
}
export type MapColors = ReturnType<typeof mapColors>;

/** The map's colours in the theme on screen. */
export function useMapColors(): MapColors {
  const theme = useTheme();
  // `theme` is already on <html> (theme.ts), which is where the tokens are read from.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => mapColors(readTokens(TOKENS)), [theme]);
}

/** Keeps a map's ground in step with the theme. Pass the result to ElectionMap's `onMap`. */
export function useTintedMap(tokens: MapTokens) {
  const [map, setMap] = useState<MapLibreMap | null>(null);
  useEffect(() => { if (map) tintBasemap(map, tokens); }, [map, tokens]);
  return [map, setMap] as const;
}

/** Repaints the dark basemap under the map in Whitehall's paper and ink, and drops its roads, so it suits both themes. */
function tintBasemap(map: MapLibreMap, tokens: MapTokens) {
  for (const layer of map.getStyle().layers) {
    if (layer.type === "background") map.setPaintProperty(layer.id, "background-color", tokens.paper);
    if (!("source" in layer) || /^(states|districts|counties)/.test(String(layer.source))) continue;
    if (layer.type === "symbol") {
      map.setPaintProperty(layer.id, "text-color", tokens["ink-2"]);
      map.setPaintProperty(layer.id, "text-halo-color", tokens.paper);
      map.setPaintProperty(layer.id, "text-halo-width", 1.25);
    } else if (/^water/.test(layer.id) && layer.type === "fill") {
      map.setPaintProperty(layer.id, "fill-color", tokens["paper-2"]);
    } else {
      map.setLayoutProperty(layer.id, "visibility", "none");
    }
  }
}
