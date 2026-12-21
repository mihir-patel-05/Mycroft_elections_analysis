import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountSession } from "./api";
import { signInRequired } from "./flags";
import { gateView } from "./gate";
import { SignInGate } from "./SignInGate";
import { ACCOUNT_QUERY_KEY } from "./useAccount";

const ann: AccountSession = { user: { email: "ann@example.com", name: "Ann Alder" }, expiresAt: "2027-01-20T00:00:00.000Z" };
const at = (pathname: string, search = "", hash = "") => ({ pathname, search, hash });
const signedOut = { isPending: false, isError: false, data: null };

function render(location: string, { required, account }: { required?: boolean; account?: AccountSession | null } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (account !== undefined) client.setQueryData(ACCOUNT_QUERY_KEY, account);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[location]}>
        <SignInGate required={required}><p>Whitehall</p></SignInGate>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("with sign-in switched off (the default)", () => {
  it("is off when its build settings are unset", () => {
    expect(signInRequired).toBe(false);
  });

  it("shows every page as before and asks the server nothing", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const path of ["/", "/races/PA-07", "/login", "/monitor"]) expect(render(path)).toBe("<p>Whitehall</p>");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("with sign-in switched on", () => {
  it("shows a gated page to someone signed in", () => {
    expect(render("/races/PA-07", { required: true, account: ann })).toBe("<p>Whitehall</p>");
  });

  it("shows an open page without checking", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const path of ["/login", "/privacy", "/data/files", "/research/login"]) expect(render(path, { required: true })).toBe("<p>Whitehall</p>");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("holds a gated page back while it checks", () => {
    const markup = render("/map", { required: true });
    expect(markup).toContain("Checking your sign-in");
    expect(markup).not.toContain("Whitehall");
  });

  it("holds a gated page back from someone signed out", () => {
    expect(render("/map", { required: true, account: null })).not.toContain("Whitehall");
  });
});

describe("what the gate shows", () => {
  it("sends someone signed out to sign in, keeping the address", () => {
    expect(gateView({ gated: true, location: at("/races/PA-07", "?from=x", "#polls"), account: signedOut }))
      .toEqual({ show: "login", to: "/login?next=%2Fraces%2FPA-07%3Ffrom%3Dx%23polls" });
  });

  it("shows a failed check, with its reason, instead of sending anyone round to sign in", () => {
    const failed = { isPending: false, isError: true, error: new Error("Sign-in is not configured"), data: undefined };
    expect(gateView({ gated: true, location: at("/"), account: failed })).toEqual({ show: "failed", message: "Sign-in is not configured" });
  });

  it("keeps someone signed in on the page if a later re-check fails", () => {
    const blip = { isPending: false, isError: true, error: new Error("offline"), data: ann };
    expect(gateView({ gated: true, location: at("/map"), account: blip })).toEqual({ show: "page" });
  });

  it("waits while checking, and lets open pages through", () => {
    expect(gateView({ gated: true, location: at("/map"), account: { isPending: true, isError: false } })).toEqual({ show: "checking" });
    expect(gateView({ gated: false, location: at("/login"), account: { isPending: true, isError: false } })).toEqual({ show: "page" });
  });
});
