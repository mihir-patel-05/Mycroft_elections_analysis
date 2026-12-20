# Feature Specification: The race page

**Feature Branch**: `p2/race` | **Created**: 2026-12-20 | **Status**: In progress | **Features**: Working Whitehall (#191)

**Input**: One page for each 2026 Senate and House race at `/races/:code`, with its result, its certification, its night, its swing by county and the signals before it, followed by the old War Room dossier's panels. A list of every race at `/races`.

## Why

The old race page (the War Room's dossier) was built before the election. It talks about a race still to be decided and leaves out the result. Whitehall holds the result, the certification record, the night and the signals, but they live on separate screens. This page puts one race's whole story in one place.

## User stories

### 1. See the result (P1)
As a journalist, I can open a race and see who won, by how much and whether the result is certified.

1. **Given** a race is called, **then** the head says the result ("Democratic hold, D+1.6"). **Given** it is not, **then** it says who leads, never who won.
2. **Given** a race went to a runoff, **then** the winner comes from the runoff, never from the first round. **Given** a ranked-choice race has a final round, **then** that round is shown beside the first choices.
3. **Given** the 2024 race here was on the same lines, **then** its result is shown; **otherwise** the page says why not.
4. **Given** a certification is recorded, **then** its date, source and the change from the last unofficial count are shown, per candidate. **Given** none is, **then** the page says "No certification recorded yet".

### 2. See how the night went (P1)
As an analyst, I can drag through this race's night: its count, margin, share counted and market prices, and open the same moment in the replay.

1. **Given** a gap in the record, **then** the lines stop and start again.
2. **Given** market prices, **then** they are hourly marks labelled "market price", never a line.

### 3. See where it moved (P2)
As a researcher, I can see the swing from 2024 by county on the map and in a table, or the reason it can't be compared.

### 4. Check the signals (P2)
As a reader, I can see what the market and the polls said at the cut-off, and "No public polling" with its reason when there were none.

### 5. Find a race (P1)
As anyone, I can list every 2026 race, filter by chamber, state and status, sort, search, and share the list as a link.

## Requirements

- **FR-001** The head shows the race in words and chips for certified (with date), who called it and when, recount, contested, runoff, unopposed, ranked choice and redrawn for 2026.
- **FR-002** Certified comes from the race's certification state, not its final status (a certified unopposed race still says "Unopposed").
- **FR-003** Unofficial against certified is shown only when the API holds both counts.
- **FR-004** The night has its own scrubber. Its moment is `at` in the address. It reuses the replay's charts, not copies.
- **FR-005** Panels below the first screen load when they come into view. Each says what failed and offers a retry.
- **FR-006** The list holds 470 rows and stays fast; its filters, sort and search live in the address. A race with no result yet is listed and says so.
- **FR-007** `pa-7` and `AK-AL` settle on the canonical address (`PA-07`, `AK-00`). An unknown code says what a code looks like and links to the list.
- **FR-008** No CSV button. Nothing speaks of the election as still ahead.

## Edge cases

Unopposed races with no votes counted; races called for two candidates (to a runoff); a runoff not stored yet; ranked-choice races; a recount or contest recorded after certification; redrawn districts; at-large districts; Senate specials; no Kalshi market; no polling; no county votes; every API down.

## Out of scope

CSV files (F-15), news, the forecast model's methodology and editing a certification (that is the admin's job).

## Decisions

1. **The old dossier's panels move into the page unchanged in what they do**, in Whitehall's look. The pre-election watch toggle stays, as "Watch".
2. **The night's moment opens on the race's last change**, so the final count shows at once.
3. **The market panel's hourly price line becomes unjoined hourly marks**, as every price in Whitehall is.
4. **Swing by county compares 2024 president with 2026 House or Senate** by default, because 2024 House has no county results.
