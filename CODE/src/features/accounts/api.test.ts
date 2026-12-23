import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthRequestError, deleteAccount, fetchAccount, signInWithGoogle, signOut, signOutEverywhere } from "./api";

const reply = (status: number, body?: unknown) =>
  vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

afterEach(() => vi.unstubAllGlobals());

describe("the account client", () => {
  it("sends the cookie with every call and never caches", async () => {
    const fetch = reply(200, { user: { email: "a@example.com", name: null }, expiresAt: "2027-01-20T00:00:00.000Z" });
    vi.stubGlobal("fetch", fetch);
    await fetchAccount();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/auth\/me$/);
    expect(init.credentials).toBe("include");
    expect(init.cache).toBe("no-store");
  });

  it("reads 401 as signed out, not as a failure", async () => {
    vi.stubGlobal("fetch", reply(401, { error: "Not signed in" }));
    expect(await fetchAccount()).toBeNull();
  });

  it("passes on the server's reason when sign-in isn't set up", async () => {
    vi.stubGlobal("fetch", reply(503, { error: "Sign-in is not configured" }));
    await expect(fetchAccount()).rejects.toEqual(new AuthRequestError(503, "Sign-in is not configured"));
  });

  it("says so when the server can't be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(fetchAccount()).rejects.toMatchObject({ status: 0 });
  });

  it("posts Google's credential as JSON", async () => {
    const fetch = reply(200, { user: { email: "a@example.com", name: "A" }, expiresAt: "2027-01-20T00:00:00.000Z" });
    vi.stubGlobal("fetch", fetch);
    await signInWithGoogle("header.body.signature");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/auth\/google$/);
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ credential: "header.body.signature" }));
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("signs out with a JSON post", async () => {
    const fetch = reply(204);
    vi.stubGlobal("fetch", fetch);
    await signOut();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/auth\/logout$/);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("signs out everywhere and deletes the account as JSON, with the cookie", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await signOutEverywhere();
    await deleteAccount();
    const calls = (fetch.mock.calls as unknown as Array<[string, RequestInit]>).map(([url, init]) => [init.method, url.replace(/^.*\/api\/auth/, ""), init.credentials]);
    expect(calls).toEqual([["POST", "/logout-all", "include"], ["DELETE", "/me", "include"]]);
  });

  it("doesn't call a refused deletion done", async () => {
    vi.stubGlobal("fetch", reply(401, { error: "Not signed in" }));
    await expect(deleteAccount()).rejects.toMatchObject({ status: 401 });
  });
});
