import type { StyleSpecification } from "maplibre-gl";

/** Dark vector basemap. Override with VITE_MAP_STYLE_URL (OpenFreeMap, MapTiler, self-hosted PMTiles…). */
export const DEFAULT_MAP_STYLE_URL = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

/** The light basemap, from the same tiles; Whitehall uses both. */
export const LIGHT_MAP_STYLE_URL = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

/** Used when the basemap cannot be reached: the election overlays still render on a plain background. */
export const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#070b12" } }],
};

export async function resolveMapStyle(
  signal: AbortSignal,
  url: string = import.meta.env.VITE_MAP_STYLE_URL || DEFAULT_MAP_STYLE_URL,
  fallback: StyleSpecification = FALLBACK_STYLE,
): Promise<{ style: StyleSpecification; isFallback: boolean }> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort);
  const timer = window.setTimeout(abort, 6000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Map style returned ${response.status}`);
    return { style: (await response.json()) as StyleSpecification, isFallback: false };
  } catch (error) {
    if (signal.aborted) throw error;
    return { style: fallback, isFallback: true };
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

/** What a map of data needs from a basemap: land, water, country lines and, once zoomed in, cities. */
const QUIET_LAYERS = /^(background|water|boundary_country_(outline|inner)|place_(city|capital|town).*)$/;

/**
 * The basemap with roads, buildings, parks and its own state names left out, so the data reads first. City names
 * take the page's ink with a halo, because they sit on top of the coloured shapes.
 */
export function quietStyle(style: StyleSpecification, ink: string, halo: string): StyleSpecification {
  const layers = style.layers.filter((layer) => QUIET_LAYERS.test(layer.id)).map((layer): StyleSpecification["layers"][number] => {
    if (layer.type !== "symbol") return layer;
    // Without icons the sprite is not needed, so a missing one can't hold the map up.
    const { "icon-image": _icon, ...layout } = layer.layout ?? {};
    return {
      ...layer,
      // Cities would cover the place codes on a national view.
      minzoom: Math.max(layer.minzoom ?? 0, 6),
      layout: { ...layout, "text-anchor": "center", "text-offset": [0, 0], "text-size": 11 },
      paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.25 },
    };
  });
  const { sprite: _sprite, ...rest } = style;
  return { ...rest, layers };
}

/** A plain ground in the page's own colour. The shapes still draw on it. */
export const plainStyle = (color: string): StyleSpecification => ({ version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": color } }] });
