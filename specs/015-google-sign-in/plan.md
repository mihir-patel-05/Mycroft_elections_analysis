# Plan: Sign in with Google before Whitehall opens

## How

- **Schema** (one additive migration, `20261221140000_google_sign_in`):
  - `users`: `id` (uuid), `google_sub` (unique), `email`, `name` (nullable), `created_at`, `updated_at`,
    `last_sign_in_at`.
  - `user_sessions`: `id`, `token_hash` (unique, SHA-256 hex), `user_id` (cascade delete), `expires_at`,
    `last_used_at`, `created_at`, indexed on `user_id` and `expires_at`. The same shape as `admin_sessions`.
- **Backend** (`backend/src/features/accounts/`):
  - `google-id-token.ts`: checks a Google ID token with `google-auth-library`'s `verifySignedJwtWithCertsAsync`, given
    Google's keys (fetched and cached by the library in production, a test key in tests), the client ID and Google's two
    issuer names; then requires `RS256`, a `sub`, an email and `email_verified === true`. Errors never carry the token.
  - `accounts.ts`: `upsertGoogleUser` (by `sub`), `createSession`, `findSession` (deletes an expired one, and touches
    `last_used_at` at most once an hour), `revokeSession`. Everything takes the Prisma client as an argument.
  - `cookie.ts`: reads the session cookie from the `Cookie` header and builds the cookie's options from the settings.
  - `routes/auth.routes.ts`: `createAuthRouter({ prisma, verify, settings })`, mounted at `/api/auth` beside the
    researcher routes. `no-store` on every response, the JSON-only rule on `POST`, the per-IP limiter on
    `POST /google`, and 503 while switched off.
- **Web app** (`CODE/src/features/accounts/`):
  - `flags.ts`: `signInRequired` = `VITE_FEATURE_ACCOUNTS === "true"` and `VITE_GOOGLE_CLIENT_ID` set.
  - `paths.ts`: `isOpenPath`, `loginPath(location)`, `safeNext(raw)`. Pure, with tests.
  - `api.ts` and `useAccount.ts`: `fetch` with `credentials: "include"` to `/api/auth/*`; the check is a React Query query
    (`["account"]`, 5 minutes fresh, re-checked on focus).
  - `SignInGate.tsx`: wraps `<Routes>` in `App.tsx`. Off, it renders its children and nothing else. On, open paths pass;
    others wait for the check, then render, redirect to `/login?next=...`, or show the failure with "Try again".
  - `LoginPage.tsx` and `googleIdentity.ts`: loads `https://accounts.google.com/gsi/client` only on `/login`, renders
    Google's button, posts the credential, confirms with `/me`, then goes to `next`.
  - `SignOutButton.tsx`: in Whitehall's title bar and on `/login`.
- **Build:** `VITE_FEATURE_ACCOUNTS` and `VITE_GOOGLE_CLIENT_ID` get `ARG` lines in `CODE/Dockerfile`
  (`npm run check:build-args`).

## Settings

| Where | Variable | Default | What it does |
|---|---|---|---|
| `api` | `ACCOUNTS_ENABLED` | `false` | Turns on `/api/auth/google`, `/logout`, `/me` (also needs `GOOGLE_CLIENT_ID`) |
| `api` | `GOOGLE_CLIENT_ID` | unset | The OAuth client ID; ID tokens must be issued for it |
| `api` | `USER_SESSION_TTL_DAYS` | `30` | How long a session lasts from sign-in |
| `api` | `AUTH_COOKIE_SAME_SITE` | `none` | `none` (partitioned, for `web` and `api` on different sites) or `lax` (a shared domain) |
| `api` | `AUTH_COOKIE_DOMAIN` | unset | The parent domain for the cookie once `www` and `api` share one; unset means `api`'s host only |
| `api` | `AUTH_RATE_LIMIT_MAX` | `20` | Google sign-in attempts per IP per 15 minutes |
| `web` | `VITE_FEATURE_ACCOUNTS` | `false` | Asks for sign-in before Whitehall opens (also needs `VITE_GOOGLE_CLIENT_ID`) |
| `web` | `VITE_GOOGLE_CLIENT_ID` | unset | The same public client ID, for Google's button |

The client ID is public: it is in every page that shows Google's button. No client secret is used or needed.

## Owner steps (to switch it on)

1. **Create the OAuth client.** In Google Cloud Console, in a project Mycroft owns: APIs & Services → OAuth consent
   screen (External; app name "Mycroft Whitehall", a support email, and a privacy policy link; scopes `openid`, `email`,
   `profile` only). Then Credentials → Create credentials → OAuth client ID → **Web application**.
2. **Authorised JavaScript origins:** the `web` service's public address on Railway (for example
   `https://web-production-xxxx.up.railway.app`), the final `www` domain once there is one, and
   `http://localhost:5173` and `http://localhost:8080` for local work. No redirect URIs are needed (the button uses a
   pop-up and returns the token to the page).
3. **Set on `api`** (Railway "Mycroft" → `api` → Variables): `GOOGLE_CLIENT_ID=<the client ID>` and
   `ACCOUNTS_ENABLED=true`. Leave `AUTH_COOKIE_SAME_SITE` at `none` while `web` and `api` are on `*.up.railway.app`.
   `FRONTEND_URL` must be `web`'s address (it already is, for CORS).
4. **Set on `web`:** `VITE_GOOGLE_CLIENT_ID=<the same client ID>` and `VITE_FEATURE_ACCOUNTS=true`. Both are build
   arguments (`CODE/Dockerfile` declares them), so Railway rebuilds `web` when they change.
5. **Deploy `api` first** (its migration adds two tables), then `web`.
6. **Check:** open `web` in a private window; you should land on `/login`. Sign in; you should land where you started.
   Sign out; you should be back on `/login`. Try Safari as well as Chrome (decision 1's risk).
7. **To switch it off:** set `VITE_FEATURE_ACCOUNTS=false` on `web` (the gate goes) and, if wanted,
   `ACCOUNTS_ENABLED=false` on `api`.
8. **Once `www` and `api` share a domain:** set `AUTH_COOKIE_SAME_SITE=lax` and `AUTH_COOKIE_DOMAIN=<the parent
   domain>` on `api`, and add the new `www` origin to the OAuth client.

## Constitution check

| Principle or rule | How this meets it |
|---|---|
| VII Privacy | Only `sub`, email and name are stored; no photo, no Google token. Deleting a user deletes its sessions (cascade). Nothing about the user is logged; token errors never include the token |
| IX Auth lives in the API, apps read the session cookie | The session is made and checked by the API; the app only asks `/api/auth/me` |
| Security: sign-in rate limit and lockout | Per-IP limit on `POST /api/auth/google` (decision 5 in the spec) |
| Security: `HttpOnly` cookies, not web storage | Decision 1. The parent-domain form waits for the domain (F-09) |
| No secrets in frontend bundles | Only the public client ID is in the bundle; there is no client secret |
| Feature flags in the API and the app | `ACCOUNTS_ENABLED` and `VITE_FEATURE_ACCOUNTS`, both off by default, each with its `ARG` |
| Migrations additive | Two new tables, nothing else changed |
| Every public GET sends `Cache-Control` | `/api/auth/*` answers are per-user and send `no-store`; the cookie's path keeps it off public GETs |
| Nonpartisan, numbers, markets, missing data | Not touched |

## Risks

- **A browser that blocks partitioned cookies** can't keep the session. The login page says so; the shared domain fixes
  it. Chrome, Edge and Firefox accept partitioned cookies; check Safari before relying on it (owner step 6).
- **The gate is a front door, not a lock.** The data stays public through the API, by decision 2. Per-user data
  (section 4.12's chats) must check the session in the API, never only in the app.
- **Google's script** is loaded from `accounts.google.com` on `/login` only. `web`'s nginx sets no script CSP today; if
  one is added, it must allow `https://accounts.google.com/gsi/` for script, frame, connect and style.
