# Implementation Plan: the replay, count and scorecard reads

**Branch**: `p2/replay-api` | **Date**: 2026-12-20 | **Spec**: [spec.md](spec.md)

## Summary

Read the night with a few SQL queries that return one row per snapshot, then build each answer with small pure functions that tests can check without a database. `respondV1` keeps each answer and its ETag, so a build happens at most once every 10 minutes per answer.

## Technical context

TypeScript, Express, Prisma raw SQL, Zod 4, `node --test`. No new dependency, table or index. Real size (Phase_dev.md section 3): 9,812 snapshots, 36,342 votes, 405 calls and 6,403 prices for the night.

| File | Holds |
|---|---|
| `features/replay/contracts.ts` | Zod shapes of the five answers |
| `features/replay/night.ts` | Frames, points, gaps, milestones, sums. Pure |
| `features/replay/poll-closings.ts` | Poll closing times, checked against the web app's copy |
| `features/replay/load.ts` | The SQL: contests, race and county counts, feed reads, prices |
| `features/replay/replay.ts` | The four replay answers |
| `features/replay/scorecard.ts` | Scoring formulas. Pure |
| `features/replay/scorecard-read.ts` | The scorecard answer |
| `routes/replay-v1.routes.ts` | Parameters, caching, 400s and 404s |
| `scripts/seed-rehearsal-night.ts` | The invented night |

## Constitution check

| Rule | How |
|---|---|
| I. Nonpartisan | Formulas are tested by swapping the parties. Ties favour no one |
| II. Numbers from code | All of them, from stored rows |
| III. Prices are not forecasts | Labelled "Kalshi market price" with the price type; stored prices only |
| IV. Missing is not zero | Gaps, null prices, null margins, and not-scored races with reasons |
| V. Source and time | Every answer lists its sources and when their newest number was true |
| VIII. Mock data labelled | Left out by default; `isMockData` when allowed |
| IX. One platform | Existing tables, `/api/v1`, behind `WHITEHALL_API_ENABLED` |
