import type { AccountSession } from "./api";
import { loginPath } from "./paths";

export type GateView =
  | { show: "page" }
  | { show: "checking" }
  | { show: "login"; to: string }
  | { show: "failed"; message: string };

interface GateInput {
  /** Sign-in is required here: it is switched on and this isn't an open page. */
  gated: boolean;
  location: { pathname: string; search: string; hash: string };
  account: { isPending: boolean; isError: boolean; error?: Error | null; data?: AccountSession | null };
}

/**
 * What the gate shows (specs/015-google-sign-in FR-010). Signed in, the page. Signed out, the sign-in page with the
 * address kept. A failed check (server down, sign-in not set up) is shown as a failure, never sent to /login, where
 * signing in would fail too. A known account outlives a failed re-check, so a blip doesn't throw anyone out.
 */
export function gateView({ gated, location, account }: GateInput): GateView {
  if (!gated || account.data) return { show: "page" };
  if (account.isPending) return { show: "checking" };
  if (account.isError) return { show: "failed", message: account.error?.message || "Couldn't check the sign-in." };
  return { show: "login", to: loginPath(location) };
}
