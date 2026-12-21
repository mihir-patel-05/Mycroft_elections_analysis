# Plan: Who is running for president in 2028

## How

- **Table:** `presidential_candidates`, already migrated.
- **Code:** `backend/src/features/presidential-field/`: `names.ts` (keys, matching, FEC names), `contracts.ts` (Zod),
  `polled.ts` and `suggestions.ts` (rules), `service.ts` (reads and writes).
- **Public route:** `field-v1.routes.ts`, before the results routes, which answer 404 to the rest of `/v1`. Kept 15
  seconds in `api` and 30 in browsers and the CDN.
- **Admin routes:** `admin-presidential-field.routes.ts`, behind the admin sign-in. Changes run one at a time under a
  database lock, so two admins can't both name a nominee.
- **Polls:** read from the polls database (spec 020 stores them). No poll numbers are used, only who was named.
- **FEC:** one `/candidates/` request per lookup through the existing client and its rate limit.
- **Dashboard:** `PresidentialFieldAdmin.tsx`, above Certification.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | Same fields, wording and rules for every party; by last name; a tie between parties goes to neither. A test swaps the parties |
| II Numbers from code | The only number is a count of polls |
| III Market prices | None used |
| IV Missing is not zero | Unread polls are null, not 0; an unknown date or state is null |
| V Source and time | Each entry has a link; the answer names the list and VoteHub with their times. **Exception:** entries are changed in place, so past statuses are not kept, and there is no `IngestionRun` for a hand-kept list; who changed it last, and when, is stored |
| VI AI | None used |
| VII Privacy | Nothing about readers is stored |
| VIII Mock data | Tests use fictional names; the table ships empty |
| Feature flags | `WHITEHALL_API_ENABLED` for the public route, `VITE_FEATURE_2028` for the pages |
| Security | Admin sign-in on every call, strict bodies, `http(s)` links only, no private field in the public answer |
| Accessibility | Labelled inputs, keyboard use, messages read aloud, status in words |
