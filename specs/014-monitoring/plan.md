# Implementation Plan: Monitoring (F-04)

**Spec:** [spec.md](spec.md) · **Branch:** `phase0/f04-monitoring`

## How

No migration, no new Railway service. Two new dependencies: `@sentry/node` in `backend/` and `@sentry/react` in `CODE/`.

| File | Holds |
|---|---|
| `backend/src/services/monitoring/config.ts` | Reads the monitoring settings from the environment (its own Zod schema, so `config/env.ts` is untouched) |
| `backend/src/services/monitoring/scrub.ts` | Pure scrubbing of Sentry events and breadcrumbs |
| `backend/src/services/monitoring/sentry.ts` | Loads `@sentry/node` only with a DSN; `reportError`, `reportAlert`, the Express error capture |
| `backend/src/instrument.ts` | Imported first by `server.ts`, so Sentry is on before the app starts |
| `backend/src/services/monitoring/readiness.ts` | The database query with a time limit, for `/api/health/ready` |
| `backend/src/services/monitoring/stale-data.ts` | The three checks, the alert repeat rule, the scheduled run |
| `backend/src/scripts/monitoring-test.ts` | `npm run monitoring:test`: sends a test error and alert |
| `CODE/src/lib/monitoring/sentry.ts` | Lazy `@sentry/react`; `reportError` with a short queue |
| `CODE/src/lib/monitoring/sentry-sdk.ts` | Names the three SDK functions used, so the lazy chunk is tree-shaken (33 kB gzipped instead of 160) |
| `CODE/src/lib/monitoring/scrub.ts` | The same scrubbing rules for browser events |
| `CODE/src/lib/monitoring/analytics.ts` | Adds the Umami script with its attributes and the `before-send` hook |
| `CODE/src/main.tsx` | Starts both, and wraps the app in the root error boundary |
| `CODE/src/components/ErrorBoundary.tsx` | Reports a caught render error |
| `CODE/Dockerfile`, `CODE/vite.config.ts` | Build args; release and environment fall back to Railway's build variables |

**Lazy loading.** `web` imports `@sentry/react` with `import()` behind the DSN check, so the main bundle grows by about 1 kB
gzipped; the Sentry chunk is fetched only on a build that has a DSN. `api` does the same with `@sentry/node`.

**Express.** Sentry's Express auto-instrumentation needs `node --import`, which would change the start command on Railway.
Instead, the existing error handler calls `reportError` with the method and route path. Process-level errors are Sentry's
default integrations.

**Tests.** `node:test` in `backend/` (settings, scrubbing, readiness, the checks with a fake database, and one database test
against `TEST_DATABASE_URL` that creates throwaway tables). Vitest in `CODE/` (gating, scrubbing, the script tag and hook).

## Constitution check

| Principle | How it is met |
|---|---|
| IV Missing is not zero | A missing table is "not checked yet", never "no rows"; an empty `market_ticks` counts from boot, not from zero |
| VII Privacy | Cookieless analytics; query strings and fragments dropped from analytics and error reports; no IP, body, cookie or header leaves |
| No secrets in bundles | Only a DSN and a website ID reach `web`, both public by design; the bundle scan passes |
| Feature flags | Every part is off until its setting is filled; `STALE_DATA_ALERTS_ENABLED` turns the check off |
| `VITE_*` needs an ARG | Each new name has one; `check:build-args` passes |
| Jobs never overlap | The check is a few read queries, safe to run twice, inside the one `api` (PLAN.md 0.2) |
