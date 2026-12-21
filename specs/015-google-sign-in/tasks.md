# Tasks: Sign in with Google before Whitehall opens

- [x] T1 The migration and Prisma models for `users` and `user_sessions` (FR-002, FR-003)
- [x] T2 The `api` settings, all off or empty by default (FR-009)
- [x] T3 `google-id-token.ts` and its tests with a test key, no network: good token, wrong audience, wrong issuer,
      expired, unverified email, bad signature, unknown key (FR-001)
- [x] T4 `accounts.ts` and its database tests: first sign-in creates, second reuses by `sub` and updates email and name,
      session create, expire, revoke, hash-only storage (FR-002, FR-003)
- [x] T5 `cookie.ts` and its tests: reading the cookie, `none` and `lax` options (FR-004)
- [x] T6 `/api/auth` routes and their tests: 503 when off, 415 without JSON, `no-store`, 401 for a bad token, the rate
      limit, sign-in to me to logout with a fake verifier (FR-005 to FR-009)
- [x] T7 Web flags and `CODE/Dockerfile` `ARG`s (FR-015)
- [x] T8 `paths.ts` and its tests: open paths, return address kept, unsafe `next` refused (FR-011, FR-013)
- [x] T9 The account client and the check (FR-010)
- [x] T10 `/login` with Google's button, and the blocked-cookie message (FR-012)
- [x] T11 The gate in `App.tsx` and its tests: off changes nothing, open paths pass, redirect with the return address,
      failure shows "Try again" (FR-010, FR-015)
- [x] T12 Sign out in Whitehall's title bar and on `/login` (FR-014)
- [x] T13 `e2e/`: with sign-in off nothing changed (`/` opens Whitehall, `/login` is not a page, `/api/auth/me` is 503
      and `no-store`)
- [x] T14 `.env.example` files, `PLAN.md` and `Phase_dev.md` updated
- [x] T15 Lint, types, build arguments, unit tests, build, backend tests with a database, end-to-end
