import { describe, expect, it } from "vitest";
import { find } from "./find";
import { isCurrentTab, TABS, type Tab } from "./tabs";

const tabs: Tab[] = [{ label: "The result", to: "/" }, { label: "Signals", to: "/signals" }, { label: "Election night", to: "/night" }];
const counties = new Map([["04013", "Maricopa County"], ["42127", "Wayne County"], ["26163", "Wayne County"]]);
const labels = (text: string) => find(text, tabs, counties).map((item) => `${item.kind}: ${item.label}`);

describe("find", () => {
  it("finds one race from its code, however it is typed, and its district", () => {
    for (const text of ["pa-07", "PA 7", "pa07"]) {
      expect(find(text, tabs, null).slice(0, 2)).toEqual([
        { kind: "House race", label: "PA-07 · Pennsylvania", to: "/races/PA-07" },
        { kind: "District", label: "PA-07 · Pennsylvania", to: "/places/PA-07" },
      ]);
    }
    expect(find("NC Senate", tabs, null)[0].to).toBe("/races/NC-SEN");
    expect(find("ak-al", tabs, null)[0].to).toBe("/races/AK-00");
  });

  it("finds a state, with its Senate race when it has one", () => {
    expect(labels("ohio")).toEqual(["State: Ohio", "Senate race: OH-SEN · Ohio"]);
    expect(labels("pennsyl")).toEqual(["State: Pennsylvania"]);
    expect(labels("PA")[0]).toBe("State: Pennsylvania");
  });

  it("finds screens by any of their words", () => {
    expect(labels("night")).toEqual(["Screen: Election night"]);
    expect(labels("sign")).toEqual(["Screen: Signals"]);
  });

  it("finds counties once their names are loaded, and tells same-named ones apart", () => {
    expect(labels("wayne")).toEqual(["County: Wayne County, PA", "County: Wayne County, MI"]);
    expect(find("wayne", tabs, null)).toEqual([]);
  });

  it("finds nothing for blank or unknown text, and never more than eight", () => {
    expect(find("  ", tabs, counties)).toEqual([]);
    expect(find("zzzz", tabs, counties)).toEqual([]);
    expect(find("ca", tabs, counties).length).toBeLessThanOrEqual(8);
  });
});

describe("isCurrentTab", () => {
  const current = (pathname: string) => TABS.filter((tab) => isCurrentTab(tab, pathname)).map((tab) => tab.label);
  it("marks one tab, and keeps it marked on the pages under it", () => {
    expect(current("/")).toEqual(["The result"]);
    expect(current("/races/PA-07")).toEqual(["Races"]);
    expect(current("/night/wall")).toEqual(["Election night"]);
    expect(current("/simulator")).toEqual(["Simulator"]);
    expect(current("/early-vote")).toEqual([]);
  });
});
