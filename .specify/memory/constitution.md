# Mycroft Constitution

Rules that apply to every feature in every Mycroft app. Each one is testable: someone reviewing a pull request can say whether it was followed.

Mycroft is a suite of political and policy analysis tools on one data platform. **Mycroft Whitehall**, the U.S. election analysis tool (formerly the War Room), is the first app and the only one being built now (decided Nov 26, 2026). These rules apply to Whitehall today and to every later Mycroft app.

Rules marked **(proposed)** were recommended by Claude and adopted with version 1.0.0 so that Phase 2 could start. The product owner has not confirmed them one by one, and can change them under Governance.

## Core Principles

### I. Nonpartisan
No endorsements, no ideology-based recommendations, and no "likelihood of socialism/fascism" style indexes. Every party, candidate and outlet gets the same prompts, fields, bins, colours, wording and evidence rules. Candidates and outlets are listed in a fixed neutral order (alphabetical unless a spec says otherwise). Shifts use symmetric wording ("4.2 points toward Republicans" / "toward Democrats"), never "surge" or "collapse". Ties never resolve to one party.
*Check:* a reviewer can swap the party labels in any new screen, prompt or formula and nothing else changes.

### II. Numbers come from code, not AI
Odds, money, polls, votes, indexes and model outputs come from APIs, deterministic formulas and versioned models. AI only reads text, links events to stored numbers and explains them with citations. It never produces a displayed number or index value.
Every published model or index has a versioned methodology page, and each run is logged with its model version, git commit and input hash so the same inputs and code give the same output (`model_runs`, as `agent_runs` and `IngestionRun` do today).
*Check:* every displayed number traces to a column filled by code, not by a model response.

### III. Market prices are not forecasts
Market prices are labelled "market price" and show the venue, price type (midpoint or last trade) and fetch time. Prices and model outputs are stored and labelled separately. Nothing reads as trading advice, and no screen tells a user to buy or sell.

### IV. Missing is not zero
Unknown, stale, partial, suppressed, unopposed, not-yet-reported and unavailable data each get their own visible state and legend entry. "No public polling" is not 0, an unopposed race is "Unopposed", not 0 votes, and a failed request is never stored as zero. Leaving rows out is counted and shown, never silent.

### V. Every number has a source and a time
Every displayed number shows its source, its "as of" time and a link to its methodology or the original filing. Every externally sourced row links to a `DataSource`, an `IngestionRun` and a `RawArtifact`, and the raw payload is kept in the bucket before parsing.
History is append-only: a correction is a new row or snapshot, publishing moves a pointer, and nothing is overwritten. So any page can be rebuilt "as of" a past time.

### VI. AI output is cited, logged and reviewed
1. Every AI claim cites a stored source. With no source, the agent says "not found".
2. Every run stores its model, prompt version, input hash, output and token counts in `agent_runs`.
3. AI content carries an "AI summary" badge linked to its sources.
4. Anything summarizing a named person goes to the admin review queue before it publishes. Tags, picks by ID and briefs can publish automatically.
5. Agents never predict winners and never rank news by outlet ideology.
6. Untrusted text (headlines, bill text, user questions) reaches a model inside a marked data boundary, and every model-facing endpoint has a topic limit and a spend cap.

### VII. Privacy
Street addresses never go into logs, analytics, URLs or durable storage; after lookup we keep only the district ID. We never collect anyone's intended vote, and a forecasting-league pick is never a user's own vote. Analytics are cookieless and drop query strings. We never sell or monetize vote intentions or reading profiles. Deleting an account deletes its sessions, saved work and chats.

### VIII. Mock data is always labelled
Fictional fixtures (`ZZ`/`EX` identities) carry `MOCK` labels and can never be shown as live data. Rehearsal and test feeds (for example civicAPI test data) stay off unless explicitly enabled for a rehearsal.

### IX. One data platform, many thin apps
No app gets its own backend or database. Every app reads the same versioned `/api/v1`, which is also the public read API. Per-app user state lives in its own Postgres schema in the shared database. Auth lives in the API, and apps only read the session cookie. A change an app depends on ships to the API first and stays backward compatible within `/api/v1`.

## Engineering Rules

- **Branching:** branch from `Mycroft_post_election_branch`, open every PR against it, never against `main` or `2026Midterm_intel_v2`, and merge `origin/Mycroft_post_election_branch` into your branch to resolve conflicts. One feature spec = one PR where possible.
- **Checks before merging:**
  - `CODE/`: `npm run lint -- --max-warnings 0 && npm run typecheck && npm run check:build-args && npm test && npm run build`
  - `backend/`: `npm run typecheck && npm run build && npm run test:results`
  - `models/` (once it exists): `ruff check && pytest`, plus the TypeScript–Python contract test.
  - CI (`.github/workflows/ci.yml`) runs on every PR into `Mycroft_post_election_branch` (since Nov 30). Its **CI passed** check must be green before merging. It also fails a PR that edits or deletes an existing migration, or adds a backend test file that `npm test` doesn't run.
- **Feature flags** gate every new module, in both the API (`*_ENABLED`) and the app (`VITE_FEATURE_*`). Each `VITE_*` flag needs an `ARG` line in the app's Dockerfile, or its Railway value never reaches the build.
- **No secrets in frontend bundles.** Keys live in Railway service variables.
- **Migrations:** Prisma migrations in `backend/prisma/` are the only thing that changes the schema. Python never creates or alters tables, and its database role can write only to `model_*` tables. **(proposed)** Migrations are additive by default. A destructive change (drop, rename, type change) uses expand-then-contract over two deploys, is called out in the PR, and ships only after a verified backup from that night.
- **Jobs and feeds:** long syncs never run inside an `api` replica. They run as cron services or queue jobs, are safe to run twice, and never overlap (`SyncLease`). Live feeds and ingestors (`market-feed`, `results-ingestor`) run as exactly one replica.
- **Testing (proposed):** tests are required for:
  - every formula, index and model
  - every ingestion parser (against a saved real payload)
  - every `/api/v1` route's Zod contract
  - every "missing is not zero" state a spec names

  Database tests run against `TEST_DATABASE_URL`, and fixtures follow principle VIII.
- **Accessibility:** WCAG 2.2 AA. Colour is never the only cue: tooltips and panels state the winner, margin or value in words, and maps, legends and charts work with a keyboard and a screen reader.
- **Performance:** p75 LCP at most 2.5 s on mobile for public pages. p95 at most 750 ms for our own read APIs. Replay loads in under 3 s. Every public GET sends `Cache-Control`, so election-night spikes land on the CDN, not the database.
- **Security:**
  - Every sign-in path has a rate limit and lockout.
  - Sessions use `HttpOnly` cookies on the parent domain, not web storage.
  - API keys are hashed and scoped.
  - Every paid outside API has a daily spend cap.
  - **(proposed)** Each app's first public release re-checks the open items in `SECURITY_REVIEW.md` and passes `npm audit` with no high or critical findings.

## Governance

- **Where it lives:** `.specify/memory/constitution.md`. PLAN.md §1 and §7 point to it instead of repeating the rules, so there is one source.
- **Who can change it:** the product owner.
- **How a change is made:** a PR that edits the constitution, bumps its version, says why, and updates any spec or plan the change breaks. `/speckit-analyze` is re-run on open features after a change.
- **Versioning:** MAJOR for a removed or redefined principle, MINOR for a new principle or rule, PATCH for wording.
- **Compliance:** every `/speckit-plan` includes a constitution check, and every PR description names any principle it touches.

**Version**: 1.0.0 | **Ratified**: 2026-12-20 | **Last Amended**: 2026-12-20
