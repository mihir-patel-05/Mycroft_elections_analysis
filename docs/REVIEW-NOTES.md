# Review notes on the Mycroft setup (Dec 15, 2026)

A read of `PLAN.md` §0, `Phase_dev.md`, the tech stack review, the Whitehall prototype README, `CLAUDE.md` and the repo itself, done before coding starts. Small, clear fixes were made directly (see the end). Everything below is a judgment call, so it's listed here for you to decide rather than written into the plan.

## Top issues

1. **The schedule is two weeks stale, and the data loss it warns about is happening.**
   The last code commit on the branch is the CI gate (Nov 30). `Phase_dev.md` §3 moved Phase 0 to Dec 11, and that date has passed with no `market_ticks` or `signal_archive` migration. Decisions 1 to 6 in `Phase_dev.md` §14 were due Dec 7 to Dec 18. Every day without F-20 and F-50 is data that can't be recovered.
   *Suggestion:* ship F-20 and F-50 as plain Postgres tables before anything else (they're small), then reset every date in `PLAN.md` §0.4 and `Phase_dev.md` §2 from today.

2. **Phase 1 is a lot of platform for one developer before a first release.**
   Phases 1 and 2 run side by side (Dec 7 to Jan 4): a staging environment, splitting the backend into five services, Redis, and a database move to TimescaleDB, PostGIS and pgvector, while also building eight screens. `Phase_dev.md` §15 already names this as the top risk.
   *Suggestion:* for the Jan 15 release, keep only what the release needs: staging, the tick and archive tables, cache headers, nightly exports, and moving the cron jobs out of `api` (H2, M9). Defer Redis, the multi-replica `api` and the TimescaleDB/PostGIS move until after the release, when real traffic shows they're needed. Whitehall is free and starts with little traffic.

3. **Spec Kit isn't ready, and its inputs aren't in the repo.**
   `.specify/memory/constitution.md` is still the blank template, and there's no `specs/` folder yet. The spec inputs, including `06-features.md`, which the F-nn list in `PLAN.md` §0.4 depends on, live only in the git-ignored `mycroft-spec-inputs/` folder on your computer. If that folder is lost, the feature source of truth goes with it.
   *Suggestion:* run `/speckit-constitution` first, and commit the spec inputs (for example to `docs/spec-inputs/`) unless something in them must stay private.

4. **Blockers that only you can clear are still open.**
   - Whether the Nov 3 record and the #136 lock are in Mycroft's `Postgres` (it blocks F-10, the replay, which is on the never-cut list).
   - The domain (it blocks Cloudflare and F-09).
   - Security M4 (the anonymous Gemini chat is an open LLM proxy with no spend cap) and M5 (no lockout on the researcher login). M4 costs money if abused; the plan already recommends removing the chat.
   - Making **CI passed** a required check in the branch protection rule.

5. **The plan is spread across two long files that repeat each other.**
   `PLAN.md` is about 1,400 lines, and only §0 (about 140) is current; the rest is pre-election history. `Phase_dev.md` repeats the status and dates in `PLAN.md` §0.3 to §0.5 and already disagrees with it (Phase 0 ends Dec 4 in one and Dec 11 in the other; the phase numbers differ). Two copies of the status will keep drifting.
   *Suggestion:* keep status and dates in one place (`Phase_dev.md` is the more detailed one) and have `PLAN.md` §0 point to it. Later, move `PLAN.md` §1 to §7 into `docs/archive/` and leave §0 plus the working agreements (§7) as the plan.

## Smaller points

- `CLAUDE.md` says every change goes through a pull request into `Mycroft_post_election_branch`. Today's doc commits went straight to the branch because you asked for them pushed; for code, keep to the PR rule so CI runs.
- Several reference docs in `docs/plans/` (civicAPI, news agents, polling) describe pre-election behavior. They stay where they are because code comments point to them by path; if you rename them later, update those comments too.
- The F-11 spec input still needs the "any two elections, 2018 to 2026" change before `/speckit-specify` (`Phase_dev.md` §15).

## What was changed on Dec 15

- Superseded docs moved to `docs/archive/` (listed in `docs/archive/README.md`); nothing deleted.
- `SECURITY_REVIEW.md` moved from the repo root to `docs/reviews/`.
- Every link the moves broke was fixed (`PLAN.md`, `Phase_dev.md`, the tech stack review, the Whitehall prototype README).
- New `docs/README.md` with a reading order; the root `README.md` now uses the Mycroft and Whitehall names.
- The Whitehall prototype README now links the clickable prototype.
