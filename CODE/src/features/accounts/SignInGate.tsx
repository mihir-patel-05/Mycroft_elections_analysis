import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { signInRequired } from "./flags";
import { gateView } from "./gate";
import { isOpenPath } from "./paths";
import { useAccount } from "./useAccount";

function Notice({ children }: { children: ReactNode }) {
  return <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background p-8 text-center text-foreground">{children}</main>;
}

function Gate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const gated = !isOpenPath(location.pathname);
  // Always called, so the app below isn't remounted when moving between open and gated pages.
  const account = useAccount({ enabled: gated });
  const view = gateView({ gated, location, account });

  switch (view.show) {
    case "page":
      return <>{children}</>;
    case "checking":
      return <Notice><p role="status" className="text-sm text-muted-foreground">Checking your sign-in…</p></Notice>;
    case "login":
      return <Navigate to={view.to} replace />;
    case "failed":
      return (
        <Notice>
          <p role="alert" className="text-sm">Couldn&apos;t check whether you&apos;re signed in: {view.message}</p>
          <button type="button" className="rounded-md border px-3 py-1.5 text-sm" onClick={() => void account.refetch()}>Try again</button>
        </Notice>
      );
  }
}

/**
 * Sign in with Google before Whitehall opens (specs/015-google-sign-in). Wraps the app's routes. With sign-in switched
 * off (the default) it renders its children and nothing else: no request, no redirect.
 */
export function SignInGate({ children, required = signInRequired }: { children: ReactNode; required?: boolean }) {
  return required ? <Gate>{children}</Gate> : <>{children}</>;
}
