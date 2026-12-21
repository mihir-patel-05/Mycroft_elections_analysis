import { describe, expect, it } from "vitest";
import { analyticsSettings, BEFORE_SEND_NAME, beforeSend, DEFAULT_UMAMI_SCRIPT_URL, startAnalytics } from "./analytics";

function fakeDocument() {
  const appended: Array<{ attributes: Record<string, string>; defer: boolean; src: string }> = [];
  const doc = {
    createElement: () => {
      const element = { attributes: {} as Record<string, string>, defer: false, src: "", setAttribute(name: string, value: string) { element.attributes[name] = value; } };
      return element;
    },
    head: { appendChild: (node: unknown) => appended.push(node as (typeof appended)[number]) },
  };
  return { doc, appended };
}

describe("analytics", () => {
  it("settings: blank means off, with the Umami Cloud script by default", () => {
    expect(analyticsSettings({})).toEqual({ websiteId: undefined, scriptUrl: DEFAULT_UMAMI_SCRIPT_URL, domains: [] });
    expect(analyticsSettings({ websiteId: " abc ", scriptUrl: "https://stats.example/s.js", domains: "whitehall.example, www.whitehall.example," }))
      .toEqual({ websiteId: "abc", scriptUrl: "https://stats.example/s.js", domains: ["whitehall.example", "www.whitehall.example"] });
  });

  it("adds nothing without a website ID", () => {
    const { doc, appended } = fakeDocument();
    const global: Record<string, unknown> = {};
    expect(startAnalytics(analyticsSettings({}), doc, global)).toBe(false);
    expect(appended).toEqual([]);
    expect(global).toEqual({});
  });

  it("adds the script with query strings, fragments and Do Not Track handled", () => {
    const { doc, appended } = fakeDocument();
    const global: Record<string, unknown> = {};
    expect(startAnalytics(analyticsSettings({ websiteId: "site-1", domains: "whitehall.example" }), doc, global)).toBe(true);
    expect(appended).toHaveLength(1);
    expect(appended[0].src).toBe(DEFAULT_UMAMI_SCRIPT_URL);
    expect(appended[0].defer).toBe(true);
    expect(appended[0].attributes).toEqual({
      "data-website-id": "site-1",
      "data-exclude-search": "true",
      "data-exclude-hash": "true",
      "data-do-not-track": "true",
      "data-before-send": BEFORE_SEND_NAME,
      "data-domains": "whitehall.example",
    });
    expect(global[BEFORE_SEND_NAME]).toBe(beforeSend);
  });

  it("the before-send hook strips query strings and fragments from the address and referrer", () => {
    expect(beforeSend("event", { website: "site-1", url: "/race/PA-07?view=map&q=1#x", referrer: "https://www.google.com/search?q=my+address", title: "PA-07" }))
      .toEqual({ website: "site-1", url: "/race/PA-07", referrer: "https://www.google.com/search", title: "PA-07" });
    expect(beforeSend("event", { website: "site-1", url: "https://whitehall.example/replay#t=2", referrer: "" }))
      .toEqual({ website: "site-1", url: "https://whitehall.example/replay", referrer: "" });
  });
});
