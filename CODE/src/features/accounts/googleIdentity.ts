/**
 * Google Identity Services ("Sign in with Google"), loaded from Google only when the sign-in page needs it. The button
 * opens Google's pop-up and hands back an ID token for the `openid email profile` scopes; we never see a password or a
 * Google access token.
 */
const SCRIPT_URL = "https://accounts.google.com/gsi/client";

export interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleAccountsId {
  initialize(config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    ux_mode?: "popup" | "redirect";
    auto_select?: boolean;
    context?: "signin" | "signup" | "use";
    itp_support?: boolean;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: { type?: "standard"; theme?: "outline" | "filled_blue"; size?: "large"; text?: "signin_with"; shape?: "rectangular"; width?: number },
  ): void;
  disableAutoSelect(): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

let loading: Promise<GoogleAccountsId> | null = null;

/** Loads Google's script once and resolves with its sign-in API. A failed load can be retried. */
export function loadGoogleIdentity(): Promise<GoogleAccountsId> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleAccountsId>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const id = window.google?.accounts?.id;
      if (id) resolve(id);
      else reject(new Error("Google's sign-in script loaded without its sign-in API."));
    };
    script.onerror = () => {
      script.remove();
      loading = null;
      reject(new Error("Couldn't load Google's sign-in button. Check the connection, or an ad blocker, and try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** After signing out, Google shouldn't sign the same account back in by itself. A no-op if the script isn't loaded. */
export function disableGoogleAutoSelect() {
  window.google?.accounts?.id?.disableAutoSelect();
}
