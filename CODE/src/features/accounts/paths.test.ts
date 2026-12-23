import { describe, expect, it } from "vitest";
import { isOpenPath, loginPath, nextFrom, safeNext } from "./paths";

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
    expect(loginPath({ pathname: "/races/PA-07", search: "?from=x", hash: "#polls" })).toBe("/login?next=%2Fraces%2FPA-07%3Ffrom%3Dx#polls");
    expect(safeNext("/races/PA-07?from=x#polls")).toBe("/races/PA-07?from=x#polls");
  });

  it("is left off for home", () => {
    expect(loginPath({ pathname: "/" })).toBe("/login");
  });

  it("survives the round trip through the sign-in page", () => {
    const back = (asked: Parameters<typeof loginPath>[0]) => nextFrom(new URL(loginPath(asked), "https://site.example"));
    expect(back({ pathname: "/compare", search: "?from=2020&to=2024", hash: "#table" })).toBe("/compare?from=2020&to=2024#table");
    expect(back({ pathname: "/" })).toBe("/");
    // A sign-in address made before the hash was kept apart.
    expect(nextFrom({ search: "?next=%2Fcompare%23table", hash: "" })).toBe("/compare#table");
    expect(nextFrom({ search: "?next=%2F%2Fevil.example", hash: "#x" })).toBe("/");
  });

  it("never puts the hash where it would be sent to the server", () => {
    const login = new URL(loginPath({ pathname: "/2028/map", search: "?mode=dem", hash: "#dem=jane-doe_IA" }), "https://site.example");
    expect(login.search).not.toContain("jane-doe");
    expect(login.hash).toBe("#dem=jane-doe_IA");
  });

  it("goes home for anything that isn't an address on this site", () => {
    for (const raw of [null, undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "\\\\evil.example", "javascript:alert(1)",
      "evil.example", "/\tevil", "/a\\b", "/login", "/login?next=/map", "/" + "a".repeat(3000)]) {
      expect(safeNext(raw), String(raw)).toBe("/");
    }
  });
});
