# Feature Specification: Election-night replay, with how the count came in

**Feature Branch**: `p2/replay` | **Created**: 2026-12-20 | **Status**: In progress | **Features**: F-10, F-16 (#139)

**Input**: Play, step and scrub the night of Nov 3, 2026, from the first polls closing to the last call. The map, seat counts, call log, closest races and market prices move together. A pane shows how the count came in, by state and county.

## Why

We stored the 2026 night as it happened: every count, every call and hourly market prices. Nobody can see that record today. This screen, at `/replay`, plays it back without adding anything to it.

## User stories

### 1. Watch the night (P1)
As an analyst, I can play the night, step through it or drag to a moment, and every part of the screen shows that moment.

1. **Given** a moment T, **then** every count shown is the newest stored snapshot at or before T, and its own "as of" time can be seen.
2. **Given** T is before a call, **then** that race is not shown as called. **Given** a call was later withdrawn, **then** it stops counting from that time and the call log shows both events.
3. **Given** two candidates are tied, **then** neither party gets the race.
4. **Given** the replay is playing, **when** it reaches the last moment, **then** it stops.
5. **Given** I use only a keyboard, **then** Space plays and pauses, the arrows move one step, Shift with an arrow moves to the next or previous call, and Home and End go to the ends. Typing in a box is never interrupted.

### 2. Follow one race (P1)
As a journalist, I can pick a race from the map, a table or a box and see its votes, margin, share counted and market price on one time axis.

1. **Given** the feed missed part of the night, **then** the lines stop and start again. Nothing is drawn in between.
2. **Given** market prices, **then** they are separate hourly marks labelled "Market price (Kalshi, hourly)", never a line.
3. **Given** a call, **then** it is marked on every chart and says who made it.

### 3. Share a moment (P1)
As a user, I can copy a link, and it opens the same moment, race, map layer and geography.

### 4. See how the count came in (P2)
As an election researcher, I can see how much of each state's or county's final count was in at the moment, when it passed 50%, 90% and 99%, and how the margin moved.

1. **Given** a milestone was passed during a gap, **then** a range is shown, not a time.
2. **Given** a place is not certified, **then** its shares are marked provisional.
3. **Given** a margin moved, **then** the wording is the same for both parties and claims no cause.
4. **Given** a count went down, **then** the row says so.

## Requirements

- **FR-001** Share counted is votes at the moment divided by the final count. `percent_reporting` is never used.
- **FR-002** Seat counts show called, leading and not counted separately, with the Senate seats not up this year. Races missing from the record are counted on screen.
- **FR-003** The scrubber marks calls and gaps, and a screen reader hears the time ("Nov 3, 9:05 PM ET").
- **FR-004** `at`, `race`, `lens` (map layer) and `layer` (geography) live in the address. They replace the current entry, and are written at most once a second while playing.
- **FR-005** Unopposed races say "Unopposed". Ranked-choice races say the count is first choices only. A race that went to a runoff wins nobody the seat.
- **FR-006** Before the polls close, a race says the polls are open. After they close with no votes, it says no votes are counted yet. These never look the same.
- **FR-007** 2020 and 2024 show the reason there is no replay, with a way to switch year.
- **FR-008** Working out one moment for 470 races takes under 16 ms on a laptop. The screen is usable in under 3 s on a throttled phone.
- **FR-009** With reduced motion set, nothing animates and play starts at its slowest speed. Nothing ever plays by itself.

## Edge cases

Two candidates of one party in a race; an independent in the top two; a call before any votes; a call whose time is when we first saw it; votes before the state's last polls close; a certified count smaller than an earlier count; a price with one side missing; a race or a link that does not exist; prices or the count failing while the replay works.

## Out of scope

Other nights, prices between the hours, estimates of votes still to come, and CSV files (F-15).

## Decisions

1. **It opens on the final moment**, so the result shows at once. Play then starts from the beginning.
2. **The time axis has two scales.** The night, in five-minute steps, gets most of the width; the hourly steps after it get the rest. The screen marks where the scale changes. Play skips hours after the night when nothing changed.
3. **The middle of the seat bar is the majority line.** It is the same distance from both ends, so neither party's line sits closer.
4. **"Closest" leaves out races with less than 10% counted** and says how many, because a race with 50 votes in is always close.
5. **Closeness is the gap between the top two candidates**, so races between two Democrats or two Republicans are measured like any other. "D+4.2" is used only when the top two are a Democrat and a Republican.
6. **A race called for two candidates** (both go to a runoff) is shown as "To a runoff" and counts as a seat not decided.
