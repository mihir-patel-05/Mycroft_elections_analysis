import type { StyleSpecification } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { plainStyle, quietStyle } from "./mapStyle";

const style = {
  version: 8, sprite: "https://example.test/sprite", glyphs: "https://example.test/{fontstack}/{range}.pbf", sources: {},
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#eee" } },
    { id: "landcover", type: "fill", source: "tiles" },
    { id: "road_major", type: "line", source: "tiles" },
    { id: "water", type: "fill", source: "tiles" },
    { id: "boundary_state", type: "line", source: "tiles" },
    { id: "boundary_country_inner", type: "line", source: "tiles" },
    { id: "place_state", type: "symbol", source: "tiles" },
    { id: "place_city_dot_r2", type: "symbol", source: "tiles", minzoom: 4, layout: { "icon-image": "circle", "text-field": "x" } },
  ],
} as unknown as StyleSpecification;

describe("the quiet basemap", () => {
  const quiet = quietStyle(style, "#111", "#fff");

  it("keeps land, water, country lines and cities, and drops roads, parks and the basemap's own state names", () => {
    expect(quiet.layers.map((layer) => layer.id)).toEqual(["background", "water", "boundary_country_inner", "place_city_dot_r2"]);
  });

  it("needs no sprite, and keeps the fonts our own labels use", () => {
    expect(quiet.sprite).toBeUndefined();
    expect(quiet.glyphs).toBe(style.glyphs);
    expect(quiet.layers.at(-1)).toMatchObject({ minzoom: 6, layout: { "text-field": "x" }, paint: { "text-color": "#111", "text-halo-color": "#fff" } });
    expect(quiet.layers.at(-1)).not.toHaveProperty("layout.icon-image");
  });

  it("falls back to one plain layer in the page's colour", () => {
    expect(plainStyle("#abc").layers).toEqual([{ id: "background", type: "background", paint: { "background-color": "#abc" } }]);
  });
});
