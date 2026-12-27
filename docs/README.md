# Mycroft docs: start here

Mycroft is the suite of political and policy analysis tools. Whitehall is its U.S. election analysis tool (formerly the War Room, built in `CODE/`), and it's the only thing being built right now.

## Read these first, in this order

| # | File | What it gives you | Length |
|---|---|---|---|
| 1 | [`../PLAN.md`](../PLAN.md) §0 only (lines 1 to 142) | The current plan: names, scope, decisions, the Whitehall feature list (F-nn) and the stack. Sections 1 to 7 are pre-election history; skip them unless a feature needs them | ~140 lines |
| 2 | [`../Phase_dev.md`](../Phase_dev.md) | The build phases with tasks and "done when" tests. `PLAN.md` §0 wins where they disagree | ~740 lines |
| 3 | [`prototypes/whitehall/README.md`](prototypes/whitehall/README.md) | The Whitehall prototype: the design canvas, the clickable prototype, and the design rules | ~140 lines |
| 4 | [`plans/mycroft-tech-stack-options.md`](plans/mycroft-tech-stack-options.md) | Why Option B, and what each tool is. Read a section when a tool is new to you | ~1,060 lines |
| 5 | [`REVIEW-NOTES.md`](REVIEW-NOTES.md) | A review of the setup (Dec 15): gaps, contradictions and suggestions | short |
| 6 | [`../Phase_2C.md`](../Phase_2C.md) | Whitehall as a 2028 forecasting tool (direction decided Dec 21; features and dates proposed). What we have, the new forecasting features (F-80 to F-99) and an order to build them in | ~300 lines |
| 7 | [`prototypes/whitehall-forecast/README.md`](prototypes/whitehall-forecast/README.md) | The clickable prototype of the Phase 2C forecast screens, in Whitehall's look, with invented data | short |

## Reference: how the existing pieces work

These describe code that already runs. The code points to them by path, so they stay where they are.

| File | What it covers |
|---|---|
| [`plans/lock-2026-record.md`](plans/lock-2026-record.md) | Locking the 2026 record (#136): final counts, certification, Kalshi settlements. Replay, swing and the scorecard read from it |
| [`plans/deploy-admin.md`](plans/deploy-admin.md) | Putting the admin dashboard on Railway, and how to certify a state with it |
| [`plans/civicapi-results.md`](plans/civicapi-results.md) | Election-night results from civicAPI: ingest, tiers, validation |
| [`plans/news-agents.md`](plans/news-agents.md) | News ingestion through Apify and the AI-picked top stories |
| [`plans/polling-data.md`](plans/polling-data.md) | Polls from VoteHub in the separate polls database |
| [`plans/war-room-frontend.md`](plans/war-room-frontend.md) | The pre-election War Room look and its feature flag (history; Whitehall's look is in the prototype) |
| [`reviews/SECURITY_REVIEW.md`](reviews/SECURITY_REVIEW.md) | The Oct 29 security, data-integrity and reliability review. Codes like M4 and H2 in other docs point here |
| [`reviews/WHITEHALL_QC_CHECKLIST.md`](reviews/WHITEHALL_QC_CHECKLIST.md) | The hand check of the live site, screen by screen (Dec 24), with the oddities seen while writing it |
| `prototypes/election-dashboard-poc.html` | The first dashboard proof of concept. The web app's CSS was ported from it |

## Elsewhere in the repo

- `CLAUDE.md`: the short rules for agents (names, scope, branch, hosting, stack, specs).
- `CODE/public/geo/SOURCES.md`: map data sources and licensing.
- `.specify/`: Spec Kit setup. Specs will go in `specs/NNN-name/`.

## Archive

Superseded docs (pre-election plans, old mockups, the original PRD) are in [`archive/`](archive/README.md). Nothing was deleted.
