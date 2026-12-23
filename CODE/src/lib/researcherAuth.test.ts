import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getResearcherToken, logoutResearcher, setResearcherToken } from "./researcherAuth";

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("researcher sign-out", () => {
  it("ends the token on the server and forgets it here", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    setResearcherToken("abc");
    await logoutResearcher();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/auth\/researcher\/logout$/);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer abc" });
    expect(getResearcherToken()).toBeNull();
  });

  it("forgets the token here even when the server can't be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    setResearcherToken("abc");
    await expect(logoutResearcher()).rejects.toThrow();
    expect(getResearcherToken()).toBeNull();
  });
});
