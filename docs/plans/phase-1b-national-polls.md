# Phase 1B: national polls from VoteHub

**Status:** built on Dec 21, 2026, not deployed. The spec, its decisions and the owner steps are in `specs/020-national-polls/`. It still needs a feature ID in `PLAN.md` section 0.4. The poll counts in section 1 are out of date: VoteHub's totals later on Dec 21 were 3,252 approval, 1,213 favorability, 751 generic ballot and 330 primary polls, 1,920 of them from before 2025.

**Dates:** Jan 4 to Jan 15, 2027 *(proposed)*, alongside the rest of Phase 1 (`Phase_dev.md` section 6). About 3 to 4 days of work.

**Goal:** Store the national polls VoteHub publishes (presidential approval, favorability, the generic ballot and the 2028 primaries), feed them into the daily signal archive, and show approval and favorability on Whitehall's home page.

**Why it sits in Phase 1.** Phase 1 is otherwise housekeeping, with no features. This is a small feature that uses only what already runs: the existing poll sync, the `polling` database and the one `api` process. It adds no service and no cost.

## 1. Where we start

Whitehall already reads VoteHub. `docs/plans/polling-data.md` has the full history, including the move to `polling.votehub.com` on Dec 18.

| | In Whitehall now | On VoteHub (checked Dec 21) |
|---|---|---|
| Senate and House race polls | Synced every 3 hours into the `polling` database, matched to races, with an admin review queue | 124 Senate, 19 House |
| Presidential approval, generic ballot | Fetched live by `GET /api/polls/national` and held in memory. Never stored | 1,297 approval, 745 generic ballot (none since Nov 2) |
| Favorability (Trump, Vance) | Not read | 1,211 polls |
| 2028 presidential primary | Not read | 326 polls, national and some states |
| Governor | Skipped on purpose: we have no candidate list to match against | 710 polls |
| VoteHub's own averages | Not read | `/averages` lists 143 series. `/averages/{key}/values` gives one value a day, back to Jan 21, 2025 for approval |

**About the API.** 6,437 polls in all. Lists come in pages of up to 500 (`limit`, `offset`), newest first. No key. Answers are cached for 60 seconds. CC BY 4.0, so every screen that shows these polls credits VoteHub. It is a beta with no version number, and no stated price or rate limit.

**Found by probing, not in VoteHub's docs:** `/averages`, `/averages/{key}`, `/averages/{key}/values` and `/pollsters`. Check them against the documentation in the spec before relying on them.

## 2. Steps

### Step 1B.1: store the national polls

- Add `approval`, `favorability`, `generic-ballot` and `presidential-primary` to the existing sync (`backend/src/services/polls/poll-sync.ts`).
- These polls have a subject and no race, so they skip the race matcher and the review queue.
- One migration on the polls schema (`backend/prisma/polls/schema.prisma`): `office` allows only Senate and House today. Add a way to mark a poll as national, with its subject (for example "Donald Trump", "JD Vance", "2028 Democratic").
- The parser (`votehub-client.ts`) refuses these poll types today. Let them through, and bump `VOTEHUB_PARSER_VERSION`.
- `GET /api/polls/national` then reads the database instead of calling VoteHub, and keeps its "last good answer" behaviour.
- Fix the `User-Agent`, which still says "VoteInformed" and links to the old repository.

### Step 1B.2: feed the daily signal archive (F-50)

- Each day, write our `polls-avg-v1` value for each national series into `signal_archive`.
- F-50 is due Dec 29, before this phase. It starts with the signals we already store (Kalshi prices and race poll averages); the national series join it here.
- Nothing is lost by the wait, because step 1B.3 fills in the days before.

### Step 1B.3: backfill history from VoteHub's averages

- Pull `/averages/{key}/values` once for `trump_approval`, `trump_favorability`, `vance_favorability`, `generic_ballot_2026`, `dem_primary_2028` and `gop_primary_2028`.
- Store them as VoteHub's numbers, labelled as theirs. They are never mixed with our own average, and a chart that shows both says which is which.
- Refresh daily for the series VoteHub still updates.

### Step 1B.4: show it on Whitehall's home page

- A national environment pane: approval and favorability, each with the current average, a trend line, the newest polls and the date of the newest one.
- The existing states carry over: no polls, too few polls for an average, only old polls, and source unavailable. Missing is never shown as zero.
- "Polls via VoteHub, licensed CC BY 4.0" on the pane, as on race pages.
- The generic ballot shows as a closed 2026 series, not a live one.

### Step 1B.5: 2028 primary polls, stored but not shown

- Step 1B.1 stores them. No screen is built here.
- The tracker screen stays in the backlog as #172 (`PLAN.md`: "nothing to track until late 2027").
- Why it waits: the answers are fields of ten or more candidates, which need their own rules for an average and a candidate list we don't have.

## 3. Not in it

- **Governor polls.** Left out, as now, until we have a governor candidate list to match against.
- **A 2028 primary screen** (#172).
- **A pollster ratings page.** VoteHub sends a `pollster_grade` with each poll. We store it and don't use it yet.
- **Anything for another Mycroft app.**

## 4. What changes on Railway

Nothing new. The `polling` database gains a few thousand rows, far below its 5 GB volume. Each sync makes about 15 requests to VoteHub, one a second, every 3 hours.

## 5. Risks

| Risk | What we do |
|---|---|
| The API is a beta and already moved once | The parser skips a record it can't read, with a reason. A list that stops short of its own total is an error, never a short list. The new poll types get the same tests |
| No stated rate limit | Keep to one request a second and a 3-hour schedule. Ask VoteHub whether it wants a contact address in the `User-Agent` (already open in `polling-data.md`) |
| VoteHub starts charging or closes the API | The polls we hold stay, with their raw records. The pane then shows the date of the newest poll and says the source is unavailable |
| The undocumented `/averages` endpoints change | Step 1B.3 is a backfill, so one good pull is enough. The daily refresh fails quietly and the stored history stays |
| A poll counted twice under a new ID | The Dec 20 rule for race polls (same subject, end date and sample size, shares within half a point) is extended to national polls |

## 6. Done when

- [ ] A sync stores approval, favorability, generic ballot and 2028 primary polls, and a second run changes nothing.
- [ ] `GET /api/polls/national` answers from the database, with VoteHub unreachable.
- [ ] `signal_archive` gains one row per national series per day.
- [ ] The stored history for approval starts on Jan 21, 2025 and is labelled as VoteHub's.
- [ ] Whitehall's home page shows approval and favorability with their dates and the VoteHub credit, and each empty state has its own wording.
- [ ] The checks in `PLAN.md` section 7 pass, including the database tests against `TEST_POLLS_DATABASE_URL`.

## 7. To decide in the spec

- The feature ID, and where it goes in `PLAN.md` section 0.4's order.
- Whether the home page shows our average, VoteHub's, or both.
- Which favorability subjects to show: Trump and Vance are the only two today.
- Whether to bring 1B.1 and 1B.2 forward to Dec 29, so the national series are in the signal archive from its first day.
