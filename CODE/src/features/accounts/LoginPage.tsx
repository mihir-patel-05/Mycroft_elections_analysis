import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { deleteAccount, fetchAccount, signInWithGoogle, signOutEverywhere } from "./api";
import { googleClientId } from "./flags";
import { loadGoogleIdentity, type GoogleCredentialResponse } from "./googleIdentity";
import { safeNext } from "./paths";
import { ACCOUNT_QUERY_KEY, useAccount } from "./useAccount";
import { useSignOut } from "./useSignOut";

export const COOKIE_BLOCKED =
  "Google signed you in, but this browser didn't keep Whitehall's sign-in cookie, so you'd be asked again on every page. " +
  "Allow cookies for this site (or turn off blocking of cross-site cookies) and try again.";

/** Google's own button, drawn by Google's script into a box we hold. */
function GoogleButton({ onCredential, onError }: { onCredential: (credential: string) => void; onError: (message: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // The button keeps the first callback it was given; route every later render's through a ref.
  const handlers = useRef({ onCredential, onError });
  handlers.current = { onCredential, onError };

  useEffect(() => {
    let cancelled = false;
    loadGoogleIdentity()
      .then((google) => {
        if (cancelled || !box.current || !googleClientId) return;
        google.initialize({
          client_id: googleClientId,
          ux_mode: "popup",
          auto_select: false,
          context: "signin",
          itp_support: true,
          callback: ({ credential }: GoogleCredentialResponse) => {
            if (credential) handlers.current.onCredential(credential);
            else handlers.current.onError("Google didn't return a sign-in. Try again.");
          },
        });
        google.renderButton(box.current, { type: "standard", theme: "outline", size: "large", text: "signin_with", shape: "rectangular", width: 280 });
      })
      .catch((failure: unknown) => {
        if (!cancelled) handlers.current.onError(failure instanceof Error ? failure.message : "Couldn't load Google's sign-in button.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return <div ref={box} className="flex min-h-[44px] justify-center" />;
}

/**
 * /login (specs/015-google-sign-in). Signs in with Google, confirms the session, then goes back to the address the
 * visitor asked for. Someone already signed in can continue or sign out here.
 */
export default function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const account = useAccount();
  const signOut = useSignOut();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const before = document.title;
    document.title = "Sign in · Whitehall";
    return () => {
      document.title = before;
    };
  }, []);

  async function finish(credential: string) {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle(credential);
      // The cookie is the session. If the browser didn't keep it, say so here instead of looping through the gate.
      const confirmed = await fetchAccount();
      if (!confirmed) {
        setError(COOKIE_BLOCKED);
        return;
      }
      queryClient.setQueryData(ACCOUNT_QUERY_KEY, confirmed);
      navigate(next, { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-in failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const signedIn = account.data;
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12 text-foreground">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Sign in to Whitehall</CardTitle>
          <CardDescription>Mycroft&apos;s election analysis. Sign in with your Google account to continue.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {account.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">Checking your sign-in…</p>
          ) : signedIn ? (
            <div className="space-y-3">
              <p className="text-sm">
                You&apos;re signed in as <strong>{signedIn.user.name ?? signedIn.user.email}</strong>
                {signedIn.user.name ? <span className="text-muted-foreground"> ({signedIn.user.email})</span> : null}.
              </p>
              <div className="flex gap-2">
                <Button asChild>
                  <Link to={next} replace>Continue</Link>
                </Button>
                <Button variant="outline" onClick={() => void signOut.signOut()} disabled={signOut.pending}>
                  {signOut.pending ? "Signing out…" : "Sign out"}
                </Button>
              </div>
              <div className="flex gap-4">
                <Button variant="link" className="h-auto p-0" onClick={() => void signOut.signOut(signOutEverywhere)} disabled={signOut.pending}>
                  Sign out on every device
                </Button>
                <Button
                  variant="link"
                  className="h-auto p-0 text-destructive"
                  onClick={() => {
                    if (window.confirm("Delete your Whitehall account? This can't be undone.")) void signOut.signOut(deleteAccount);
                  }}
                  disabled={signOut.pending}
                >
                  Delete account
                </Button>
              </div>
            </div>
          ) : account.isError ? (
            <div className="space-y-3">
              <p role="alert" className="text-sm text-destructive">{account.error.message}</p>
              <Button variant="outline" onClick={() => void account.refetch()}>Try again</Button>
            </div>
          ) : (
            <>
              <GoogleButton onCredential={(credential) => void finish(credential)} onError={setError} />
              {busy ? <p role="status" className="text-center text-sm text-muted-foreground">Signing you in…</p> : null}
            </>
          )}
          {error || signOut.error ? <p role="alert" className="text-sm text-destructive">{error ?? signOut.error}</p> : null}
          <p className="text-xs text-muted-foreground">
            We keep only your Google account&apos;s ID, email address and name. No password, no photo.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
