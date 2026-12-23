# Feature Specification: Sign in with Google before Whitehall opens

**Feature Branch**: `phase1/google-sign-in` · **Created**: 2026-12-21 · **Status**: Built, switched off until the owner creates the OAuth client

**Input**: `PLAN.md` section 0.2 ("Sign in to use Whitehall", Dec 20) and section 4.12 (the flow), `Phase_dev.md` section
6.4a (step 1.4). This brings forward the Google sign-in part of F-01 (accounts). API keys and accounts shared across
Mycroft's apps stay deferred with the suite.

## What and why

Today anyone who has the address goes straight into Whitehall. For the next two months Mycroft is mainly for its owner,
and the owner decided on Dec 20 that visitors sign in with Google before Whitehall opens. The sign-in also gives later
per-user features (the research assistant in section 4.12) an account to hang on.

The owner hasn't created the Google OAuth client yet. So everything here ships **switched off**, and with its settings
unset Whitehall behaves exactly as it does today.

## User scenarios

### Story 1: A signed-out visitor is sent to sign in, then back (P1)

1. **Given** sign-in is on and I'm signed out, **when** I open `/races/PA-07?from=x#polls`, **then** I arrive at
   `/login`, and the address I asked for is kept.
2. **Given** the sign-in page, **when** I choose "Sign in with Google" and pick my account, **then** I arrive at
   `/races/PA-07?from=x#polls`, and Back does not take me to the sign-in page.
3. **Given** a sign-in link whose return address points to another site (`/login?next=https://evil.example`), **when** I
   sign in, **then** I arrive at Whitehall's home, not the other site.

### Story 2: Signed in, Whitehall opens as before (P1)

1. **Given** I signed in less than 30 days ago, **when** I open any Whitehall address, **then** it opens with no sign-in
   step and no visible delay beyond one quick check.
2. **Given** my session is more than 30 days old, **when** I open Whitehall, **then** I'm sent to sign in again.

### Story 3: Sign out (P1)

1. **Given** I'm signed in, **when** I choose "Sign out", **then** my session ends on the server, I'm on the sign-in page,
   and opening a Whitehall address sends me back to it.

### Story 4: Off until configured (P1)

1. **Given** the sign-in settings are unset (the default), **when** anyone opens any address, **then** the site behaves
   exactly as today: no sign-in page, no redirect, no extra request, and `/login` is "page not found".
2. **Given** the web app asks for sign-in but the API's sign-in isn't configured, **then** the gate says sign-in isn't set
   up on the server, instead of sending the visitor round in a loop.

### Story 5: Pages that stay open (P2)

1. **Given** sign-in is on, **when** a signed-out visitor opens the sign-in page, a trust page (privacy, terms,
   attribution) or `/data`, **then** it opens without signing in. Those pages don't exist yet (F-03, F-05); their
   addresses are reserved as open.
2. **Given** sign-in is on, **when** anyone calls the public API (`/api/...`, `/api/v1/...`) or the health checks,
   **then** it answers as before, without a session.

## Requirements

- **FR-001** `POST /api/auth/google` takes `{ "credential": "<Google ID token>" }`. The server checks the token's
  signature against Google's published keys, that its audience is `GOOGLE_CLIENT_ID`, that its issuer is
  `accounts.google.com` or `https://accounts.google.com`, that it hasn't expired, and that `email_verified` is true. Any
  failed check answers 401 with no detail of which check failed.
- **FR-002** The user is found by Google's `sub`, or created on the first sign-in (there is no separate sign-up). We
  store only `sub`, email and name, with timestamps: no password, no profile photo, no Google token. A later sign-in
  updates the email and name if Google's have changed.
- **FR-003** A sign-in creates our own session: an opaque random token (32 bytes) of which only the SHA-256 hash is
  stored, modelled on `AdminSession`. It expires `USER_SESSION_TTL_DAYS` (30) days after sign-in; it doesn't slide.
- **FR-004** The session token travels in an `HttpOnly`, `Secure` cookie with `SameSite` set, scoped to `Path=/api/auth`.
  It is never in the response body, `localStorage` or `sessionStorage` (decision 1).
- **FR-005** `GET /api/auth/me` answers the signed-in user's email and name and the session's expiry, or 401.
  `POST /api/auth/logout` deletes the session on the server and clears the cookie, and answers 204 whether or not there
  was one. `POST /api/auth/logout-all` ends every session of the signed-in user, and `DELETE /api/auth/me` deletes the
  user and their sessions; both answer 401 without a live session. Each Google ID token starts one session: its hash is
  kept until it can no longer be valid.
- **FR-006** Every `/api/auth/*` response (Google sign-in, logout, me) sends `Cache-Control: no-store`.
- **FR-007** `POST /api/auth/google` is rate-limited per IP: `AUTH_RATE_LIMIT_MAX` (20) attempts per 15 minutes, then 429.
- **FR-008** The `POST` routes and `DELETE /me` accept only `Content-Type: application/json`, and answer 415 otherwise.
- **FR-009** With `ACCOUNTS_ENABLED` not `true` or `GOOGLE_CLIENT_ID` unset, every `/api/auth/google`, `/logout` and
  `/me` call answers 503 "Sign-in is not configured", and nothing is written. The researcher login
  (`/api/auth/researcher/*`) is unchanged.
- **FR-010** In the web app, with `VITE_FEATURE_ACCOUNTS=true` and `VITE_GOOGLE_CLIENT_ID` set, every address except the
  open ones (FR-011) checks `GET /api/auth/me` first. Signed out (401), the visitor goes to
  `/login?next=<the address, query and hash>`, replacing the history entry. Any other failure shows what went wrong and a
  "Try again" button, never a redirect.
- **FR-011** Open without signing in: `/login`, `/privacy`, `/terms`, `/attribution`, `/data` and anything under `/data/`,
  and the researcher pages under `/research` (they keep their own login). Everything else in the web app is gated.
- **FR-012** `/login` shows Google's own "Sign in with Google" button (Google Identity Services), requesting only the
  `openid email profile` scopes. After sign-in it confirms the session with `GET /api/auth/me` and goes to `next`. If the
  sign-in succeeded but the confirmation says signed out, the page says the browser blocked the sign-in cookie, rather
  than looping.
- **FR-013** `next` is followed only when it is a path on this site: it starts with `/`, not `//` or `/\`, and is not
  `/login` itself. Anything else goes to `/`.
- **FR-014** A signed-in visitor sees "Sign out" in Whitehall's title bar and on `/login`. Signing out ends the session
  (FR-005), tells Google not to pick the account automatically next time, and goes to `/login`.
- **FR-015** With `VITE_FEATURE_ACCOUNTS` not `true` or `VITE_GOOGLE_CLIENT_ID` unset, the web app is unchanged: no gate,
  no `/login` route, no request to `/api/auth`, and Google's script is never loaded.

## Edge cases

- **The API is down or slow** when a gated page opens: the page says it couldn't check the sign-in and offers "Try
  again". It doesn't send the visitor to `/login`, where signing in would fail too.
- **The session expires mid-visit:** the check runs again when the tab regains focus (at most every 5 minutes) and on the
  next page load; a 401 then sends the visitor to sign in, keeping the address.
- **A Google account without a verified email,** or a token for another app's client ID: 401, "Google couldn't confirm
  this account", and nothing is stored.
- **Google's keys can't be fetched:** 503 "Couldn't reach Google to check the sign-in"; nothing is stored.
- **The same Google account signs in on two devices:** two sessions; signing out on one leaves the other.
- **A deleted session token is replayed:** 401.

## Out of scope

- The `/account` page and the research assistant itself (section 4.12). Until the page exists, `/login` holds "Delete
  account" and "Sign out on every device".
- API keys and accounts shared across Mycroft's apps (F-01's other parts).
- Gating the public API. It's read-only public data, and Cloudflare will cache it (Phase 1 step 1.2).
- Allow-listing which Google accounts may sign in. Any Google account with a verified email can; see "Open questions".
- Creating the Google OAuth client, and setting variables on Railway (owner steps, `plan.md`).

## Decisions

Those marked **(proposed, owner to confirm)** are the defaults this spec chose for the questions `Phase_dev.md` 6.4a
left open. Each can change without a rewrite.

1. **A cookie, not a bearer token in web storage.** The constitution (principle IX and the security rules) says sessions
   use `HttpOnly` cookies, not web storage: a script injected into the page can read `localStorage` but not an `HttpOnly`
   cookie. Section 4.12 chose a bearer token because `web` and `api` are on different `*.up.railway.app` hosts, which
   are on the Public Suffix List, so a cookie from `api` is a third-party cookie there. This spec keeps the cookie and
   handles that:
   - **While `web` and `api` are on different sites** (today): `SameSite=None; Secure; Partitioned`. A partitioned
     cookie (CHIPS) is stored under the site that is open in the tab, so the browser sends it to `api` only from pages
     of `web`, and it isn't blocked as a tracking cookie. This is the default (`AUTH_COOKIE_SAME_SITE=none`).
   - **Once `www` and `api` share a domain** (with the domain, F-09): `SameSite=Lax` on the parent domain
     (`AUTH_COOKIE_SAME_SITE=lax`, `AUTH_COOKIE_DOMAIN=.example.org`), which is the constitution's long-term form.
   - **Cross-site request forgery:** the `POST` routes need a JSON body, so a browser sends a CORS preflight first, and
     the API answers that only for the allow-listed origins. A partitioned cookie also isn't sent from another site's
     pages.
   - **The risk:** a browser that blocks even partitioned cookies drops the session. FR-012 says so on the page instead
     of looping. The cure is the shared domain.
   - **`Path=/api/auth`** keeps the cookie off every public read, so those stay cacheable. Section 4.12's chat routes
     will widen the path when they land.
2. **Open without signing in (proposed, owner to confirm):** the sign-in page, the trust pages and `/data` (once they
   exist), the researcher pages (their own login), the health checks, and the whole public API. Only the web app is
   gated, so the gate is a front door, not a lock on the data: everything Whitehall shows is public data any visitor
   could read from the API. Shared links (#198) aren't built yet; when they are, their link-preview images should open
   without signing in, so previews work in chat apps, while the page they open stays gated.
3. **Sessions last 30 days (proposed, owner to confirm),** fixed from sign-in (`USER_SESSION_TTL_DAYS`), as section 4.12
   planned. There's no "remember me" choice.
4. **The researcher and admin logins stay separate (proposed, owner to confirm),** as section 4.12 says. A Google
   account is neither a researcher nor an admin.
5. **No lockout beyond the rate limit.** The constitution asks every sign-in path for a rate limit and lockout. There is
   no password here to guess, so the per-IP limit (FR-007) is the lockout: after 20 attempts in 15 minutes an IP waits.
6. **Two switches on each side.** `ACCOUNTS_ENABLED` and `GOOGLE_CLIENT_ID` on `api`, `VITE_FEATURE_ACCOUNTS` and
   `VITE_GOOGLE_CLIENT_ID` on `web`, following the constitution's `*_ENABLED` / `VITE_FEATURE_*` rule and the names
   section 4.12 planned. Each side does nothing until both of its own are set.

## Open questions

- **Who may sign in?** Any Google account with a verified email, by this spec. For an owner-only period the owner may
  want an allow-list of emails (`AUTH_ALLOWED_EMAILS`); it would be a small follow-up.
- **The consent screen needs a privacy policy link,** which needs the trust pages (F-05) or a stopgap page.
