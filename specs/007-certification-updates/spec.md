# Spec: Certification updates (F-13)

**Branch:** `p2/certification` · **Issue:** #153 · **Date:** Dec 20, 2026 · **Status:** built, not deployed

## What and why

States certify their results through December. Until we record it, every 2026 race on Whitehall reads "unofficial". An
editor should be able to open `admin`, say "West Virginia certified on this date, here is the link", and see every West
Virginia race change on the site, with the last unofficial count kept.

## What worked before this (checked Dec 20)

| Step | Before |
|---|---|
| Record a certification for a state or one race, with a link | Worked |
| The race then reads "Certified [date]" with the link | Worked |
| A new snapshot is published and the old one stays in history | **Missing.** Only an event was written; the snapshot did not change |
| Certified counts that differ from ours | **Missing.** The state's numbers could only be typed as a note |
| Change per candidate from the last unofficial count | **Missing** |
| Undo | **Deleted** the event, which breaks the append-only rule |
| States past their deadline | Not flagged |
| A civicAPI pass after a certification | **Could replace** the certified count with a newer unofficial one |
| The results job after Jan 6 | Stopped on Jan 6, 2027 |
| `admin` on Railway | Never deployed |

## User stories

1. **(P1)** As an editor, I pick a state, enter its date and link, see a preview of every race, and certify them all "as
   counted" in one step.
2. **(P1)** As an editor, when the state's counts differ, I type or paste them, and the preview shows the change for each
   candidate before anything is published.
3. **(P1)** As a reader, I see "Certified Dec 4" with the state's link, and what changed since the last unofficial count.
4. **(P1)** As an editor, I can undo an entry. Nothing is deleted: the undo is itself an entry, and the site goes back to
   what it showed before.
5. **(P2)** As an editor, I see which states are past their deadline with races not certified.
6. **(P2)** As an editor, I can record a recount, a court contest, a ranked-choice final round and a runoff's result.
7. **(P1)** As the owner, I can put `admin` on Railway by following one page of steps.

## Requirements

- **R1** Every entry publishes a new snapshot for each race it changes, in one transaction: all the races or none. The
  earlier snapshot stays, marked superseded, with its votes untouched.
- **R2** An entry stores who made it, when, the state's link, and a copy of what was entered.
- **R3** "As counted" copies the locked count. If the count moved after the preview, the entry is refused and asks for a
  new preview.
- **R4** Entered counts need a number for every candidate and the race total. A missing number is an error, never 0.
- **R5** `/api/v1/bootstrap` and `/contests/:id/results/current` carry the certified state, date and link, and a
  `certification` object with the last unofficial count and the change per candidate.
- **R6** Certifying a whole state leaves out races already certified, in a recount or contested, and says which and why.
- **R7** An undo appends an entry and publishes a snapshot with the numbers from before. Only a race's latest entry can be
  undone.
- **R8** A civicAPI pass never replaces a certified count. After a recount starts or an entry is undone, it can again.
  It can set a certified race's winner call only for the candidate the certified votes elect: a clear lead, no ranked choice,
  no runoff.
- **R9** A state past its deadline with a race not certified is flagged in admin. The public site never shows it as certified.
- **R10** The results job runs until Jan 31, 2027 unless the variable says otherwise.

## Edge cases

- **Recount after certification:** the race reads "Recount", stops counting as certified, and is certified again later.
- **Ranked choice (AK, ME):** certification and the final round are entered separately, in either order.
- **Runoffs (LA-05, LA-06):** certifying November's count reads "First round certified Nov 17 · a runoff decides the seat". The
  runoff's certified result is then entered as the final round and shown beside November's count.
- **Unopposed with no votes counted (FL-10):** reads "Unopposed · certified", never "0 votes".
- **County rows:** when the state's counts differ from ours, the race total is certified and its counties stay
  "unofficial", because the entry does not cover them.

## Decisions

- **Entry is by hand.** No source offers certification as data.
- **November's first round and the runoff stay on one race**, so the site keeps 470 races.
- **"As counted" is the editor's statement** that the state's certified totals match ours. Admin says so beside the button.
- **Deadlines are not loaded.** NCSL's and Ballotpedia's tables could not be read automatically, and no date goes in without its
  source. The editor can paste a list with one link per state.

## Out of scope

Reading state sites automatically; certified counts by county; a separate contest for a runoff; the public screens that
show the change (the race page and home own those).

## Success

Every 2026 federal race reads certified, or gives a dated reason why not, by Jan 6, 2027.
