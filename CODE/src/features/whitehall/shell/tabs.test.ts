import { matchPath } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PATHS } from "../paths";
import { find } from "./find";
import { WHITEHALL_ROUTES } from "./routes";
import { allTabs, isCurrentTab, TABS, TABS_2028, tabsOf, viewOf } from "./tabs";

describe("the two views", () => {
  it("reads the view from the address", () => {
    for (const path of ["/2028", "/2028/", "/2028/map", "/2028/night"]) expect(viewOf(path)).toBe("2028");
    for (const path of ["/", "/map", "/night", "/races/PA-07", "/20280"]) expect(viewOf(path)).toBe("history");
  });

  it("gives each view its own strip, in order", () => {
    expect(tabsOf("history")).toBe(TABS);
    expect(tabsOf("2028").map((tab) => tab.label)).toEqual([
      "2028 hub", "Your map", "Primaries", "Forecast", "Scenarios", "Paths to 270", "Signal board", "Track record", "Election night",
    ]);
  });

  it("marks one 2028 tab at a time: the hub is not every page under it", () => {
    for (const tab of TABS_2028) expect(TABS_2028.filter((item) => isCurrentTab(item, tab.to))).toEqual([tab]);
  });

  it("has a screen for every tab, and one address each", () => {
    for (const tab of allTabs("2028")) expect(WHITEHALL_ROUTES.filter((route) => matchPath(route.path, tab.to)), tab.label).toHaveLength(1);
  });
});

describe("the find box across views", () => {
  const found = (text: string, view: "history" | "2028") => find(text, allTabs(view), null).map((item) => `${item.kind}: ${item.to}`);
  it("finds both election nights, the open view's first", () => {
    expect(found("election night", "history")).toEqual(["Screen: /night", "2028 screen: /2028/night"]);
    expect(found("election night", "2028")).toEqual(["2028 screen: /2028/night", "Screen: /night"]);
  });
  it("finds a 2028 screen from the other view, by its name or the year", () => {
    expect(found("primaries", "history")).toEqual(["2028 screen: /2028/primaries"]);
    expect(found("2028", "history")[0]).toBe("2028 screen: /2028");
    expect(found("2028 forecast", "history")).toEqual(["2028 screen: /2028/forecast"]);
  });
});

describe("with VITE_FEATURE_2028 off", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it("has no 2028 tabs, screens or search results", async () => {
    vi.stubEnv("VITE_FEATURE_2028", "false");
    vi.resetModules();
    const tabs = await import("./tabs");
    const routes = await import("./routes");
    expect(tabs.TABS_2028).toEqual([]);
    expect(tabs.allTabs("history")).toEqual(tabs.TABS);
    expect(routes.WHITEHALL_ROUTES.some((route) => route.path.startsWith(PATHS.hub2028))).toBe(false);
  });
});
