/**
 * Sign in with Google before Whitehall opens (specs/015-google-sign-in). Off unless VITE_FEATURE_ACCOUNTS is "true" and
 * VITE_GOOGLE_CLIENT_ID is set; off, the app is unchanged: no gate, no /login, no request to /api/auth, and Google's
 * script is never loaded. Both are build arguments (CODE/Dockerfile). The client ID is public, not a secret.
 */
export const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || undefined;
export const signInRequired = import.meta.env.VITE_FEATURE_ACCOUNTS === "true" && Boolean(googleClientId);
