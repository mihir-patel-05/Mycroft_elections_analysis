import { afterEach, describe, expect, it, vi } from "vitest";
import { getCandidateById, getCandidateDetailedFinances, getCandidates, getElectionById, getElectionsByState } from "./api";

const METHODS = ["log", "info", "debug", "warn", "error"] as const;

describe("what the API client prints", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  /** Everything printed while one request for "500 Congress Ave" gets `response`. */
  async function printed(response: () => Promise<Response>) {
    const lines: string[] = [];
    for (const method of METHODS) vi.spyOn(console, method).mockImplementation((...args) => void lines.push(JSON.stringify(args)));
    vi.stubGlobal("fetch", vi.fn(response));
    await getCandidates({ search: "500 Congress Ave" }).catch(() => undefined);
    return lines.join("\n");
  }

  it("is nothing when a request works", async () => {
    expect(await printed(async () => Response.json({ data: [{ name: "500 Congress Ave, Austin" }] }))).toBe("");
  });

  it("is the path and status when the server refuses, never the search or the answer", async () => {
    const text = await printed(async () => Response.json({ error: "Nothing at 500 Congress Ave" }, { status: 404 }));
    expect(text).toContain("/api/candidates: HTTP 404");
    expect(text).not.toContain("Congress");
  });
});

describe("an ID from a page address", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stays one part of its own path", async () => {
    const fetch = vi.fn(async (_url: string) => Response.json({}));
    vi.stubGlobal("fetch", fetch);
    const id = "../districts/lookup?address=10001";
    await Promise.all([getCandidateById(id), getCandidateDetailedFinances(id), getElectionById(id), getElectionsByState(id)]);
    for (const [url] of fetch.mock.calls) {
      const { pathname, searchParams } = new URL(url, "http://localhost");
      expect(pathname).toMatch(/^\/api\/(candidates|elections)\//);
      expect(searchParams.has("address")).toBe(false);
    }
    await getCandidateById("1502a1c0-f0e9-4aeb-b8aa-1b34fc5a7f3e");
    expect(fetch.mock.lastCall![0]).toMatch(/\/api\/candidates\/1502a1c0-f0e9-4aeb-b8aa-1b34fc5a7f3e$/);
  });

  it("can't be a step up the path", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(getElectionById("..")).rejects.toThrow("Not a valid ID");
    expect(fetch).not.toHaveBeenCalled();
  });
});
