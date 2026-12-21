import { describe, expect, it } from "vitest";
import { isOpenPath, loginPath, safeNext } from "./paths";

describe("pages open without signing in", () => {
  it("are the sign-in page, the trust pages, /data and the researcher pages", () => {
    for (const path of ["/login", "/privacy", "/terms", "/attribution", "/data", "/data/", "/data/past-results.csv", "/research", "/research/login", "/research/races"]) {
      expect(isOpenPath(path), path).toBe(true);
    }
  });

  it("and nothing else", () => {
    for (const path of ["/", "/map", "/races/PA-07", "/replay", "/monitor", "/war-room/race/PA-07", "/login-help", "/database", "/researchers", "/about"]) {
      expect(isOpenPath(path), path).toBe(false);
    }
  });
});

describe("the return address", () => {
  it("keeps the path, query and hash", () => {
    expect(loginPath({ pathname: "/races/PA-07", search: "?from=x", hash: "#polls" })).toBe("/login?next=%2Fraces%2FPA-07%3Ffrom%3Dx%23polls");
    expect(safeNext("/races/PA-07?from=x#polls")).toBe("/races/PA-07?from=x#polls");
  });

  it("is left off for home", () => {
    expect(loginPath({ pathname: "/" })).toBe("/login");
  });

  it("survives the round trip through the sign-in page's query string", () => {
    const login = loginPath({ pathname: "/compare", search: "?from=2020&to=2024", hash: "#table" });
    const next = new URLSearchParams(login.split("?")[1]).get("next");
    expect(safeNext(next)).toBe("/compare?from=2020&to=2024#table");
  });

  it("goes home for anything that isn't an address on this site", () => {
    for (const raw of [null, undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "\\\\evil.example", "javascript:alert(1)",
      "evil.example", "/\tevil", "/a\\b", "/login", "/login?next=/map", "/" + "a".repeat(3000)]) {
      expect(safeNext(raw), String(raw)).toBe("/");
    }
  });
});
