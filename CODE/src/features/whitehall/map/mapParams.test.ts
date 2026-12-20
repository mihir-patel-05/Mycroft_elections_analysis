import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { writeMap } from "./mapParams";
import { useMapParams } from "./useMapParams";

const DEFAULTS = { layer: "results", geography: "state" } as const;

/** What the hook makes of an address. */
function open(search: string, defaults: Parameters<typeof useMapParams>[0] = DEFAULTS) {
  let answer: ReturnType<typeof useMapParams> | undefined;
  const Probe = () => { answer = useMapParams(defaults); return null; };
  renderToString(createElement(MemoryRouter, { initialEntries: [`/map?${search}`] }, createElement(Probe)));
  return answer!;
}
const write = (search: string, patch: Parameters<typeof writeMap>[1], defaults: Parameters<typeof writeMap>[2] = DEFAULTS) => writeMap(new URLSearchParams(search), patch, defaults).toString();

describe("old War Room map links", () => {
  it("open the same layer, chamber and place", () => {
    expect(open("lens=flip&mode=odds&ooffice=house&layer=districts&state=PA&district=07")).toMatchObject({ layer: "flip", geography: "district", selected: "PA-07" });
    expect(open("lens=leader&mode=odds&state=MI")).toMatchObject({ layer: "leader", geography: "state", selected: "MI" });
    expect(open("mode=odds&ooffice=house")).toMatchObject({ layer: "results", geography: "district" });
    expect(open("lens=census&cmetric=poverty_rate&layer=counties&mode=odds&state=PA&counties=42017,42091")).toMatchObject({ layer: "census", geography: "county", censusMetric: "poverty_rate", selected: "42017", alsoSelected: ["42091"] });
    expect(open("lens=past&pyear=2016&layer=counties")).toMatchObject({ layer: "past", geography: "county", pastYear: 2016 });
    expect(open("state=PA&district=08&districts=07,08&layer=districts")).toMatchObject({ selected: "PA-08", alsoSelected: ["PA-07"] });
  });

  it("select nothing when the state is not one", () => {
    expect(open("state=ZZ")).toMatchObject({ selected: null, alsoSelected: [] });
    expect(open("state=ZZ&district=07&layer=districts")).toMatchObject({ selected: null });
  });
});

describe("the map's address", () => {
  it("is empty for a screen's defaults, and says what differs from them", () => {
    expect(write("", { layer: "results", geography: "state" })).toBe("");
    expect(write("", { layer: "flip", geography: "district" })).toBe("lens=flip&layer=districts");
    const compare = { layer: "swing", geography: "county" } as const;
    expect(write("", { geography: "state" }, compare)).toBe("layer=states");
    expect(open("layer=states", compare)).toMatchObject({ layer: "swing", geography: "state" });
    expect(open("", compare)).toMatchObject({ layer: "swing", geography: "county" });
  });

  it("drops the old chamber parameters once the geography changes, and leaves other screens' alone", () => {
    expect(write("mode=odds&ooffice=house&at=1793757900&race=GA-SEN&from=a&geo=county&place=42017", { geography: "state" })).toBe("at=1793757900&race=GA-SEN&from=a&geo=county&place=42017");
  });

  it("keeps one selection at a time, and adds places within one state", () => {
    expect(write("state=PA&district=07", { select: { place: "MI" } })).toBe("state=MI");
    expect(write("state=MI", { select: { place: "AK-00" } })).toBe("state=AK&district=00");
    expect(write("", { select: { place: "42017" } })).toBe("state=PA&counties=42017");
    expect(write("state=PA&counties=42017", { select: { place: "42091", additive: true } })).toBe("state=PA&counties=42017%2C42091");
    expect(write("state=PA&district=07", { select: { place: "PA-08", additive: true } })).toBe("state=PA&district=07&districts=07%2C08");
    expect(write("state=PA&district=07", { select: { place: "OH-01", additive: true } })).toBe("state=OH&district=01");
    expect(write("state=PA&district=07&contest=x&lens=flip", { select: { place: null } })).toBe("lens=flip");
  });
});
