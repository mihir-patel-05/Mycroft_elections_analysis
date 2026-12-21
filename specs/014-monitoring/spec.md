# Feature Specification: Monitoring (F-04)

**Feature branch:** `phase0/f04-monitoring` · **Created:** 2026-12-21 · **Status:** Built, not deployed · **Issue:** #193
**Plan:** `Phase_dev.md` section 5, task 0.6

## What and why

Every later phase changes the running system, so we need to find out when something breaks before a user does. Today an
error in `api` or `web` is only a log line nobody reads, nothing says whether anyone used the site, nothing watches the site
from outside, and if the Kalshi feed or the daily archive (F-20, F-50) stopped writing, we would only learn it when the data
we can't backfill was already gone.

This adds four things, all on free tiers, for one user, and **all off and harmless until their setting is filled in**:

1. **Errors:** Sentry in `api` and `web`, tagged with the release (the git commit) and the environment.
2. **Visits:** cookieless analytics in `web`, with query strings never reported.
3. **Uptime:** an outside service checks the site and `/api/health/ready`, which answers 503 when the database can't be reached.
4. **Stale data:** a scheduled check in `api` that alerts when `market_ticks` or `signal_archive` stop arriving, or when the
   database passes 70% of its 5 GB volume.

## User stories

1. **(P1)** As the owner, when `api` throws, I get a Sentry issue that names the release, the route and the error, and never
   a request body, a cookie, an auth header or a query string.
   *Test:* with `SENTRY_DSN` set, a thrown route error reaches Sentry; the scrubbing tests pass.
2. **(P1)** As the owner, when a screen in `web` crashes, I get a Sentry issue with the release, and the visitor sees the
   reload screen as before.
3. **(P1)** As the owner, when ticks stop for longer than the threshold, or today's archive row hasn't arrived by the set
   hour, or the database is near full, I get an alert in Sentry (when it's on) and an error line in the `api` log (always).
4. **(P1)** As the owner, when `api` or `web` is down or the database is unreachable, the uptime service emails me.
5. **(P2)** As the owner, I can see how many visits each screen gets, with no cookie, no query string and no personal data.

## Requirements

- **FR-1** Nothing is loaded or sent while its setting is empty. With no settings, `api` and `web` behave exactly as before
  (no request to Sentry or Umami, no extra script).
- **FR-2** `api` Sentry: `@sentry/node`, loaded only when `SENTRY_DSN` is set. Release from `SENTRY_RELEASE`, else Railway's
  `RAILWAY_GIT_COMMIT_SHA`. Environment from `SENTRY_ENVIRONMENT`, else `RAILWAY_ENVIRONMENT_NAME`, else `NODE_ENV`. It
  captures uncaught exceptions, unhandled rejections and every error that reaches Express's error handler. No tracing.
- **FR-3** Every event sent from `api` or `web` is scrubbed before it leaves: no request body, cookies, headers, IP address or
  user; query strings and fragments are removed from every URL, including URLs quoted in messages, exception text and
  breadcrumb text; values of parameters named like secrets (`api_key`, `token`, `key`, `password`, `secret`,
  `signature`) are masked. Console calls are never recorded as breadcrumbs (Sentry's `Console` integration is left out,
  and any `console` breadcrumb is dropped), because a log line can quote a URL that holds an address. The web API
  client logs request paths without their query strings.
- **FR-4** `web` Sentry: `@sentry/react`, imported lazily only when `VITE_SENTRY_DSN` is set (a DSN is public), so the main
  bundle doesn't grow. Release from `VITE_SENTRY_RELEASE`, else `RAILWAY_GIT_COMMIT_SHA` at build time. An error boundary at
  the app's root reports render errors; errors before Sentry has loaded are queued, at most 10.
- **FR-5** Analytics: Umami, loaded only when `VITE_UMAMI_WEBSITE_ID` is set, with `data-exclude-search`,
  `data-exclude-hash` and `data-do-not-track`, plus a `data-before-send` hook that removes query strings and fragments from
  the page address and referrer, whatever the tracker version does. No cookies (Umami sets none).
- **FR-6** `/api/health/ready` (and `/api/health`) answers 200 only after a database query succeeds within 5 seconds, else
  503 with `database: "disconnected"`; the driver's error is logged, never returned.
- **FR-7** Stale-data check, every 30 minutes and 5 minutes after boot, with each threshold a setting that `off` disables:
  - **Ticks:** the newest `market_ticks.ts` is older than `STALE_TICKS_MAX_HOURS` (default 6). Only while the Kalshi live
    feed is on (`KALSHI_LIVE_ENABLED`). An empty table counts from the moment `api` started, so a fresh deploy gets the full
    threshold before it alerts.
  - **Archive:** after `SIGNAL_ARCHIVE_DUE_HOUR_ET` (default 12, noon Eastern) there is no `signal_archive` row whose `day`
    is today's date in Eastern time.
  - **Database size:** `pg_database_size(current_database())` is over `DB_SIZE_ALERT_MB` (default 3584, 70% of 5 GiB).
- **FR-8** A table that doesn't exist yet is skipped quietly (one log line per boot), so this merges before or after F-20
  and F-50. The tables are read with raw SQL; this feature adds no migration.
- **FR-9** An alert goes to `console.error` always and to Sentry as a message (level `error`, tag `alert`) when Sentry is on.
  A problem that persists is repeated at most every 6 hours. When it clears, one `console.log` line says so.
- **FR-10** A failed check (database down) is logged and never throws into the scheduler. The readiness probe is what
  reports a down database.

## Edge cases

- `SENTRY_DSN` set but the package fails to load (an old Node): a warning is logged and `api` starts without it.
- Thin markets: a 6-hour gap overnight can be real. Raise `STALE_TICKS_MAX_HOURS` rather than ignore the alert.
- `signal_archive.day` stored in UTC instead of Eastern: at noon Eastern both calendars give the same date, so the default
  hour works either way.
- `market_ticks` without an index whose first column is `ts`: `max(ts)` scans the table. Fine at Phase 0 sizes; the
  TimescaleDB move (Phase_dev 6.7) gives it a time index.
- Several `api` copies (Phase 3): each would alert. One copy until then (PLAN.md 0.2); the check moves to a cron service
  with the rest of `node-cron`.

## Out of scope

- Performance tracing, session replay, source map upload (needs an auth token in the build; later, as a build secret).
- Alerts by SMS or chat. Sentry's own alert rules email the owner.
- Product analytics events beyond page views.

## Decisions

- **Umami, not Plausible.** Both are cookieless and drop query strings. Umami Cloud has a free Hobby plan (one user is well
  inside it); Plausible's hosted plan has only a trial, and self-hosting it means a new Railway service, which section 5.3
  rules out. Umami also takes a `data-before-send` hook, so we strip query strings ourselves instead of trusting a setting.
- **Sentry's free Developer plan**, one project each for `api` and `web`.
- **UptimeRobot's free plan** for uptime (50 monitors, 5-minute checks, email alerts). Any service that can check a keyword
  works the same way.
- **The alert threshold for size is 70% of the volume**, from `Phase_dev.md` section 15.

## Owner steps (none of this is done yet)

1. **Sentry** (sentry.io, free Developer plan): create an organisation and two projects, `mycroft-api` (Node.js, Express)
   and `mycroft-web` (React). In each, Settings → Security & Privacy: turn on "Data scrubber" and "Use default scrubbers",
   and turn off "Store IP addresses" (we don't send them; this is a second lock). Copy each project's DSN.
   Then Alerts → create an issue alert on each project: "A new issue is created" or "an event with tag `alert` is seen" →
   email. The stale-data alerts arrive as issues titled "Stale data: …".
2. **Umami** (cloud.umami.is, free Hobby plan): add a website with the `web` domain, copy its website ID.
3. **UptimeRobot** (uptimerobot.com, free): add three monitors, 5-minute interval, email alert after it is down for one check:

   | Monitor | Type | URL | Passes when |
   |---|---|---|---|
   | Whitehall site | Keyword | `https://<web domain>/` | the page contains `<div id="root">` |
   | API ready | Keyword | `https://<api domain>/api/health/ready` | the body contains `"database":"connected"` (a 503 also fails it) |
   | API live | HTTP(s) | `https://<api domain>/api/health/live` | status 200 |

   "API live" up and "API ready" down means the process runs but the database is unreachable. The domains are under each
   Railway service's Settings → Networking.
4. **Railway variables** (project "Mycroft", `production`):

   | Service | Variable | Value |
   |---|---|---|
   | `api` | `SENTRY_DSN` | the `mycroft-api` DSN |
   | `api` | `STALE_TICKS_MAX_HOURS`, `SIGNAL_ARCHIVE_DUE_HOUR_ET`, `DB_SIZE_ALERT_MB` | only to change the defaults |
   | `web` | `VITE_SENTRY_DSN` | the `mycroft-web` DSN |
   | `web` | `VITE_UMAMI_WEBSITE_ID` | the Umami website ID |

   `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT`, `VITE_SENTRY_RELEASE` and `VITE_SENTRY_ENVIRONMENT` need no value: Railway's
   `RAILWAY_GIT_COMMIT_SHA` and `RAILWAY_ENVIRONMENT_NAME` fill them. A `web` variable takes effect on the next build.
5. **Check it (Phase_dev 5.4):**
   - Open the site with `?test=1` and see the visit in Umami with no query string.
   - `api`: from `backend/`, `SENTRY_DSN=<api DSN> npm run monitoring:test` sends one test error and one test alert, and
     prints whether Sentry accepted them.
   - `web`: on the live site, in the browser console, run `setTimeout(() => { throw new Error("Sentry test") })`. The
     issue appears in `mycroft-web` with the commit as its release.
   - Stop `api` on Railway for six minutes and get the UptimeRobot email.

## Settings

| Service | Variable | Default | What it does |
|---|---|---|---|
| `api` | `SENTRY_DSN` | empty (off) | Turns Sentry on |
| `api` | `SENTRY_RELEASE` | `RAILWAY_GIT_COMMIT_SHA` | Release tag |
| `api` | `SENTRY_ENVIRONMENT` | `RAILWAY_ENVIRONMENT_NAME`, else `NODE_ENV` | Environment tag |
| `api` | `STALE_DATA_ALERTS_ENABLED` | `true` | The whole stale-data check |
| `api` | `STALE_TICKS_MAX_HOURS` | `6` | Hours without a tick before alerting; `off` disables |
| `api` | `SIGNAL_ARCHIVE_DUE_HOUR_ET` | `12` | Hour (1 to 23, Eastern) by which today's archive must exist; `off` disables |
| `api` | `DB_SIZE_ALERT_MB` | `3584` | Database size that alerts; `off` disables |
| `web` | `VITE_SENTRY_DSN` | empty (off) | Turns Sentry on (build time) |
| `web` | `VITE_SENTRY_RELEASE` | `RAILWAY_GIT_COMMIT_SHA` at build | Release tag |
| `web` | `VITE_SENTRY_ENVIRONMENT` | `RAILWAY_ENVIRONMENT_NAME` at build, else Vite's mode | Environment tag |
| `web` | `VITE_UMAMI_WEBSITE_ID` | empty (off) | Turns analytics on (build time) |
| `web` | `VITE_UMAMI_SCRIPT_URL` | `https://cloud.umami.is/script.js` | Where the tracker loads from |
| `web` | `VITE_UMAMI_DOMAINS` | empty (any) | Comma-separated hostnames to count; others are ignored |
