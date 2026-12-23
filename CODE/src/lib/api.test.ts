import { afterEach, describe, expect, it, vi } from "vitest";
import { getCandidates } from "./api";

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
