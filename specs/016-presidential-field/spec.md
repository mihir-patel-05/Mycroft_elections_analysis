# Spec: Who is running for president in 2028

**Branch:** `wip2028-field`, into `Phase2c` · **Plan:** `docs/plans/phase-2c-implementation.md` 4.4 · **Date:** Dec 21,
2026 · **Status:** Built, not deployed

## What and why

The 2028 pages let readers pick nominees, so they need a list of people. The owner keeps that list in the admin
dashboard, so it never depends only on an outside service. FEC filings suggest names, and polls add people many
pollsters ask about.

## User stories

1. **(P1)** As the owner, I add someone who declared, with a link to the announcement, and the site shows them within
   about a minute.
2. **(P1)** As the owner, I change someone's status when they withdraw, say they are not running or win the nomination.
3. **(P1)** As a reader, I see who I can pick and why each person is there.
4. **(P2)** As the owner, I look up who filed with the FEC and start an entry from a filing.

## Requirements

- **R1** Each entry has a name, a party (Democratic, Republican, other), a status (declared, exploring, withdrew, not
  running, nominee) and a source link. Date, home state, FEC ID and private notes are optional.
- **R2** An entry's key comes from the name when it is added ("Jane Q. Doe" is `jane-q-doe`, "J.D." is `jd`) and never
  changes, since shared links use it. Adding the same key again is refused.
- **R3** Dates are real and not in the future, states are real, links are `http(s)`, text has a length limit, and
  unknown fields are refused.
- **R4** A major party has at most one nominee, and an FEC ID is used once. "Other" is several parties, so it can have
  several nominees.
- **R5** A new status needs its own source link. Its date is empty unless given; the old one doesn't carry over.
- **R6** `GET /api/v1/field/2028` answers everyone except people marked not running, by last name. Notes, FEC IDs and
  admin names never appear. Other years are 404.
- **R7** **Polled people** are named in at least half of their party's national primary polls that ended in the last 90
  days, and are not on the admin's list. A party needs at least 3 such polls: with fewer, one pollster's choice of names
  would decide. Someone in both parties' polls goes where they are named more often, and nowhere on a tie.
- **R8** The admin's entry always wins, declined included. Two spellings are one person when only initials, a middle
  name, accents or punctuation differ. "Jr." is a different person. Nicknames are not guessed.
- **R9** If polls can't be read, the admin's list still answers, `polledFrom` is null and the answer says why.
- **R10** FEC suggestions are active 2028 filers for president who raised money and are not listed, at most 100. Nothing
  is added until the admin saves it. No key, a rate limit and a failure each say so.
- **R11** The table ships empty.

## Out of scope

Photos, biographies, running mates, a history of past statuses, and any forecast.

## Owner steps

1. After deploy, open the admin dashboard and add the people who have declared, each with a link.
2. Spell names the way polls do ("JD", not "James David"), so a person isn't listed twice.
3. To hide someone polls keep asking about, add them as "Not running".
4. `FEC_API_KEY`, already used by the FEC sync, turns on the lookup. No new settings.
