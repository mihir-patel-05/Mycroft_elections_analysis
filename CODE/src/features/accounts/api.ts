import { API_BASE_URL } from "@/lib/apiBase";

export interface Account {
  email: string;
  name: string | null;
}

export interface AccountSession {
  user: Account;
  expiresAt: string;
}

/** A failed call to /api/auth, with the server's own words where it gave some. */
export class AuthRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "AuthRequestError";
  }
}

/**
 * The session is an HttpOnly cookie that the API sets and only the API can read, so every call sends credentials and
 * the app never holds the token (specs/015-google-sign-in, decision 1).
 */
async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${API_BASE_URL}/api/auth${path}`, {
      ...init,
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
    });
  } catch {
    throw new AuthRequestError(0, "Couldn't reach Whitehall's server.");
  }
}

async function failure(response: Response, fallback: string): Promise<AuthRequestError> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return new AuthRequestError(response.status, typeof body?.error === "string" ? body.error : fallback);
}

/** The signed-in account, or null when signed out. Throws for anything else (server down, sign-in not set up). */
export async function fetchAccount(): Promise<AccountSession | null> {
  const response = await authFetch("/me");
  if (response.status === 401) return null;
  if (!response.ok) throw await failure(response, `Couldn't check the sign-in (HTTP ${response.status}).`);
  return (await response.json()) as AccountSession;
}

/** Hands Google's ID token to the API, which checks it and sets the session cookie. */
export async function signInWithGoogle(credential: string): Promise<AccountSession> {
  const response = await authFetch("/google", { method: "POST", body: JSON.stringify({ credential }) });
  if (!response.ok) throw await failure(response, `Sign-in failed (HTTP ${response.status}).`);
  return (await response.json()) as AccountSession;
}

/** Ends the session on the server and clears its cookie. */
export async function signOut(): Promise<void> {
  const response = await authFetch("/logout", { method: "POST", body: "{}" });
  if (!response.ok) throw await failure(response, `Sign-out failed (HTTP ${response.status}).`);
}

/** Ends every session of this account, on every device. A 401 means this one had already ended. */
export async function signOutEverywhere(): Promise<void> {
  const response = await authFetch("/logout-all", { method: "POST", body: "{}" });
  if (!response.ok && response.status !== 401) throw await failure(response, `Sign-out failed (HTTP ${response.status}).`);
}

/** Deletes the account and everything kept with it. */
export async function deleteAccount(): Promise<void> {
  const response = await authFetch("/me", { method: "DELETE", body: "{}" });
  if (!response.ok) throw await failure(response, `The account wasn't deleted (HTTP ${response.status}).`);
}
