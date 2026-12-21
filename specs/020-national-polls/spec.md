# Spec: National polls (Phase 1B)

**Branch:** `wip2028-polls` · **Plan:** `docs/plans/phase-1b-national-polls.md` · **Date:** Dec 21, 2026 · **Status:** built, not deployed

## What and why

VoteHub publishes presidential approval, favorability, generic ballot and 2028 primary polls. We read two of those live
and kept none. This feature stores all four, archives our averages daily, keeps VoteHub's own averages as history, and
shows approval and favorability on Whitehall's home page. It is polling data, not a forecast.

## User stories

1. **(P1)** As a visitor, I see what polls say about the president and vice president now, from when, and how that moved.
2. **(P1)** As the owner, national polls survive VoteHub going away, and each day's average is kept.
3. **(P2)** As the 2028 primaries screen, I read the stored primary polls from our API.

## Requirements

- **R1** The poll sync stores `approval`, `favorability`, `generic-ballot` and `presidential-primary` polls that ended in
  2025 or later, published, with no race code or office. Only a state primary has a state. A primary subject that names
  a place we don't know is skipped with a reason, never stored as national.
- **R2** Race reads, race averages and the admin review queue never see these polls, and an admin can't file one under a race.
- **R3** A poll under a new ID is the one we hold when its type, subject, end date and sample size match and every answer
  is within half a point.
- **R4** `GET /api/polls/national` answers from the polls database in the same shape, plus `favorability` (one series per
  person). Without a polls database, or before its first national sync, it reads VoteHub as before. The last good answer
  is served when a read fails.
- **R5** `GET /api/polls/primaries` is as `docs/plans/phase-2c-contracts.md` says. Primary polls are never averaged.
- **R6** `signal_archive` gets one row a day per national series whose average has the status `average`: race key
  `US-NATIONAL`, signal `polls-avg-v1:<poll type>:<subject>`, value the first share minus the second (approve minus
  disapprove, favorable minus unfavorable, Democratic minus Republican), unit `pts`, both shares in `detail`.
- **R7** VoteHub's own averages for six series are stored in `votehub_averages`, insert-only, once a day is over, and
  refreshed once a day after a poll sync. A failure is logged and changes nothing else.
- **R8** `GET /api/polls/national/trends` serves four of them (not the primaries), marked `calculatedBy: "VoteHub"`.
- **R9** The home page's National polls pane, below the results: approval (Trump) and favorability (Trump, Vance), each
  with our average, VoteHub's trend line, and the newest polls with dates. Each number says whose average it is. The
  2026 generic ballot is shown as closed. The pane credits "Polls via VoteHub, licensed CC BY 4.0".

## States, each in its own words

No public polls · one pollster, too few to average · only old polls · switched off · could not be loaded · VoteHub not
read for over a day · trend loading, not connected, not loaded yet, failed, or not held.

## Decisions

- **Both averages are shown.** Ours is the headline number; VoteHub's is the trend line, because ours has no history yet.
- **A VoteHub day stays as we first read it,** though VoteHub may revise it later.

## Out of scope

Governor polls, a primary average, a pollster ratings page, state approval.
