import { describe, expect, it, vi } from "vitest";
import { browserSentryOptions, createSentryReporter, QUEUE_LIMIT, sentrySettings } from "./sentry";
import { maskSecrets, scrubBreadcrumb, scrubEvent, stripQuery, stripUrlsInText } from "./scrub";

type SentryModule = typeof import("./sentry-sdk");

function fakeSentry() {
  const captured: Array<{ error: unknown; context: Record<string, unknown> }> = [];
  const init = vi.fn();
  const module = {
    init,
    withScope: (callback: (scope: { setContext: (name: string, value: unknown) => void }) => void) => {
      const context: Record<string, unknown> = {};
      (module as unknown as { context: Record<string, unknown> }).context = context;
      callback({ setContext: (name, value) => { context[name] = value; } });
    },
    captureException: (error: unknown) => captured.push({ error, context: (module as unknown as { context: Record<string, unknown> }).context }),
  };
  return { module: module as unknown as SentryModule, init, captured };
}

const dsn = "https://public@o0.ingest.sentry.io/0";

describe("web Sentry", () => {
  it("settings: blank values are unset, and the environment falls back to the build mode", () => {
    expect(sentrySettings({ dsn: " ", release: "", mode: "production" })).toEqual({ dsn: undefined, release: undefined, environment: "production" });
    expect(sentrySettings({ dsn, release: "abc123", environment: "staging", mode: "production" })).toEqual({ dsn, release: "abc123", environment: "staging" });
  });

  it("without a DSN nothing is loaded and reports are dropped", async () => {
    const load = vi.fn();
    const reporter = createSentryReporter({ dsn: undefined, release: undefined, environment: "production" }, load);
    expect(await reporter.start()).toBe(false);
    reporter.report(new Error("x"));
    expect(load).not.toHaveBeenCalled();
    expect(reporter.queued()).toBe(0);
  });

  it("loads once, sends what was queued while loading, then reports directly", async () => {
    const { module, init, captured } = fakeSentry();
    const load = vi.fn(async () => module);
    const reporter = createSentryReporter({ dsn, release: "abc123", environment: "production" }, load);
    reporter.report(new Error("early"), "\n    at Map");
    const started = reporter.start();
    expect(reporter.start()).toBe(started);
    expect(await started).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(expect.objectContaining({ dsn, release: "abc123", environment: "production" }));
    reporter.report(new Error("late"));
    expect(captured.map((entry) => (entry.error as Error).message)).toEqual(["early", "late"]);
    expect(captured[0].context).toEqual({ react: { componentStack: "\n    at Map" } });
  });

  it(`queues at most ${QUEUE_LIMIT} errors while loading`, () => {
    const reporter = createSentryReporter({ dsn, release: undefined, environment: "production" }, () => new Promise(() => {}));
    for (let i = 0; i < 25; i += 1) reporter.report(new Error(String(i)));
    expect(reporter.queued()).toBe(QUEUE_LIMIT);
  });

  it("a chunk that fails to load is logged and the queue is dropped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const reporter = createSentryReporter({ dsn, release: undefined, environment: "production" }, async () => { throw new Error("offline"); });
    reporter.report(new Error("x"));
    expect(await reporter.start()).toBe(false);
    expect(reporter.queued()).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("options collect nothing about the visitor and scrub every event", () => {
    const options = browserSentryOptions({ dsn, release: "abc123", environment: "production" });
    expect(options.dataCollection).toMatchObject({ userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false });
    expect("tracesSampleRate" in options).toBe(false);
    expect(options.beforeSend({ request: { url: "https://whitehall.example/race/PA-07?view=map#x", headers: { Referer: "https://google.com/?q=me" } }, user: { ip_address: "1.2.3.4" } }))
      .toEqual({ request: { url: "https://whitehall.example/race/PA-07" } });
  });
});

describe("console breadcrumbs (address leak through the API client's logs)", () => {
  it("init leaves out the Console integration, which records console calls as breadcrumbs", () => {
    const options = browserSentryOptions({ dsn, release: undefined, environment: "production" });
    const kept = options.integrations([{ name: "Breadcrumbs" }, { name: "Console" }, { name: "GlobalHandlers" }, { name: "Dedupe" }]);
    expect(kept.map((integration) => integration.name)).toEqual(["Breadcrumbs", "GlobalHandlers", "Dedupe"]);
  });

  it("the real SDK's defaults include Console, so the filter has something to remove", async () => {
    const { getDefaultIntegrations } = await import("@sentry/react");
    const names = getDefaultIntegrations({}).map((integration) => integration.name);
    expect(names).toContain("Console");
    expect(browserSentryOptions({ dsn, release: undefined, environment: "production" }).integrations(getDefaultIntegrations({})).map((integration) => integration.name)).not.toContain("Console");
  });

  it("a console breadcrumb is dropped, even if one gets through", () => {
    expect(scrubBreadcrumb({ category: "console", level: "log", message: "[API] Fetching: https://api.example/api/districts/lookup?address=1+Main+St", data: { arguments: ["x"], logger: "console" } })).toBeNull();
    const event = scrubEvent({ breadcrumbs: [{ category: "console", message: "[API] Fetching: /api/districts/lookup?address=1+Main+St" }, { category: "navigation", data: { to: "/race/PA-07" } }] });
    expect(event.breadcrumbs).toEqual([{ category: "navigation", data: { to: "/race/PA-07" } }]);
  });

  it("a click is dropped, because it copies the button's title and label", () => {
    const click = { category: "ui.click", message: 'button.btn.sm[type="button"][title="Signed in as ann@example.com"]' };
    expect(scrubBreadcrumb(click)).toBeNull();
    expect(scrubEvent({ breadcrumbs: [click, { category: "ui.input", message: "input" }] }).breadcrumbs).toEqual([]);
  });

  it("an email address in any text is masked", () => {
    expect(scrubEvent({ message: "No account for ann.b+x@mail.example.com.", exception: { values: [{ value: 'user "ann@example.com" missing' }] } }))
      .toEqual({ message: "No account for [email].", exception: { values: [{ value: 'user "[email]" missing' }] } });
  });

  it("console arguments are removed from any other breadcrumb", () => {
    expect(scrubBreadcrumb({ category: "app", data: { arguments: ["1 Main St"], target: "button" } })).toEqual({ category: "app", data: { target: "button" } });
  });

  it("URLs inside message text lose their query strings and fragments", () => {
    expect(stripUrlsInText("[API] Fetching: /api/districts/lookup?address=1+Main+St")).toBe("[API] Fetching: /api/districts/lookup");
    expect(stripUrlsInText("GET https://api.example/api/districts/lookup?address=1+Main+St#x failed")).toBe("GET https://api.example/api/districts/lookup failed");
    expect(scrubBreadcrumb({ category: "fetch", message: "/api/districts/lookup?address=1+Main+St" })).toEqual({ category: "fetch", message: "/api/districts/lookup" });
    expect(scrubEvent({ message: "Lookup failed for /api/districts/lookup?address=1+Main+St", exception: { values: [{ value: "at https://w.example/race?q=me" }] } }))
      .toEqual({ message: "Lookup failed for /api/districts/lookup", exception: { values: [{ value: "at https://w.example/race" }] } });
  });
});

describe("browser scrubbing", () => {
  it("drops query strings and fragments", () => {
    expect(stripQuery("/replay?t=2026-11-04T02:00Z&race=PA-07#map")).toBe("/replay");
    expect(stripQuery("https://whitehall.example/")).toBe("https://whitehall.example/");
  });

  it("masks secret-looking parameters only", () => {
    expect(maskSecrets("fetch /x?token=abc&state=PA failed")).toBe("fetch /x?token=[redacted]&state=PA failed");
    expect(maskSecrets("monkey=1")).toBe("monkey=1");
  });

  it("cleans navigation and fetch breadcrumbs, and exception text", () => {
    expect(scrubBreadcrumb({ category: "navigation", data: { from: "/a?q=1", to: "/b#c" } })).toEqual({ category: "navigation", data: { from: "/a", to: "/b" } });
    expect(scrubBreadcrumb({ category: "fetch", data: { url: "https://api.example/api/districts/lookup?address=1+Main", method: "GET", status_code: 200 } }))
      .toEqual({ category: "fetch", data: { url: "https://api.example/api/districts/lookup", method: "GET", status_code: 200 } });
    const event = scrubEvent({ exception: { values: [{ value: "Bad request ?api_key=SECRET" }] }, breadcrumbs: [{ data: { url: "/x?y=1" } }] });
    expect(event).toEqual({ exception: { values: [{ value: "Bad request ?api_key=[redacted]" }] }, breadcrumbs: [{ data: { url: "/x" } }] });
  });
});
