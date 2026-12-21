import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as bar from "./AppBar";

const render = ({ AppBar, TabStrip }: typeof bar, path: string) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <StaticRouter location={path}><AppBar results={{ kind: "loading" }} /><TabStrip /></StaticRouter>
  </QueryClientProvider>,
);

describe("the app bar", () => {
  it("shows the historical record in the historical view", () => {
    const html = render(bar, "/map");
    expect(html).toContain("Record as of");
    expect(html).toMatch(/href="\/" [^>]*aria-current="true"|aria-current="true"[^>]*href="\/"/);
    expect(html).toContain("Scorecard");
    expect(html).not.toContain("Paths to 270");
  });
  it("never shows the 2026 record in the 2028 view", () => {
    const html = render(bar, "/2028/primaries");
    expect(html).not.toContain("Record as of");
    expect(html).not.toContain("ertification");
    expect(html).toContain("Tue, Nov 7, 2028");
    expect(html).toContain("Paths to 270");
    expect(html).not.toContain("Scorecard");
  });
});

describe("with VITE_FEATURE_2028 off", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it("has no view switch", async () => {
    expect(render(bar, "/")).toContain('aria-label="View"');
    vi.stubEnv("VITE_FEATURE_2028", "false");
    vi.resetModules();
    const React = await import("@tanstack/react-query");
    const server = await import("react-dom/server");
    const router = await import("react-router-dom");
    const { AppBar } = await import("./AppBar");
    const html = server.renderToStaticMarkup(
      <React.QueryClientProvider client={new React.QueryClient()}><router.StaticRouter location="/"><AppBar results={{ kind: "loading" }} /></router.StaticRouter></React.QueryClientProvider>,
    );
    expect(html).toContain("election analysis");
    expect(html).not.toContain("2028");
  });
});
