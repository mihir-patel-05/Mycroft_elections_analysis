# Spec: News about the 2028 race (F-101)

**Branch:** `claude/2028-election-news-tab-aa086e`, into `Mycroft_post_election_branch` · **Date:** Dec 22, 2026 · **Status:** being built, every flag off

## What and why

The 2028 view shows who is running and how they poll, but not what is happening. This adds a News tab: articles that
are, or may be, about the presidential race, found once a day through a Google News scraper on Apify. The reasons,
costs and risks are in `docs/plans/news_feature_planning.md`.

## User stories

1. **(P1)** As a visitor, I see recent news about the 2028 race, Democratic and Republican coverage side by side, and
   open any article at its publisher.
2. **(P1)** As a visitor, I can tell an article about the race from one that may only be related, and hide the second kind.
3. **(P1)** As the owner, I know what the search costs, and it cannot spend past its caps.
4. **(P2)** As a visitor, I narrow the list to one person, a topic or a time, and share that view as a link.
5. **(P2)** As an admin, I hide an article or correct its label, and the change is recorded.

## Requirements

- **R1** The job searches for everyone on the presidential field's list except people who withdrew, for each party, and
  for the race as a whole. Every name uses one template, both parties the same words, and every search the same limit.
- **R2** Caps on Apify's cost for the last 24 hours and the last 30 days. When money is short every search shrinks
  equally, or the run is skipped and says why. A failed run that may have been charged counts in full.
- **R3** Missed days are caught up, 7 at most, and so are the days of a search that ran out of time. Running twice adds
  no duplicate, even when an article comes back at another link the same day, and two runs never overlap.
- **R4** Apify's answer is stored before it is read. Every article links to its run and to that file.
- **R5** People are matched by full name. A last name alone counts only when that person's own search found the
  article, and never for a name with a suffix such as "Jr.".
- **R6** Each article is labelled "about the race", "may be related" or "not related" by versioned rules. The last is
  stored and never shown.
- **R7** Labels are only added. The newest is used, and code or AI never adds one after an admin's.
- **R8** `GET /api/v1/news/2028` answers three lists of stories (Democratic, Republican, and other parties or the
  race overall), newest first, with filters for days, person, topic and "about 2028". Articles on one event within 48
  hours are one story, but articles about different people never are.
- **R9** The page shows headline, outlet, time, label, topic and people. No article text, summary or image, and nothing
  that ranks candidates or outlets.
- **R10** Not connected, never searched, nothing found, out of date and failed each have their own words. Until the server
  has news switched on and its Apify settings, the page says "Pending connection", with no error, filters or empty lists,
  and the hub and Primaries don't mention news.
- **R11** "How this list is made" says what is searched, how many names per party, what sorts the articles, and that
  more names on one side means more searches for it. It counts the articles left out or hidden in the chosen days, and
  says that staff can hide or correct one.
- **R12** The AI label is optional and off. It returns fixed codes only, is logged in `agent_runs`, has its own daily
  cap, and leaves the code's label in place when it fails.
- **R13** Admins see recent articles and runs, and can hide, show, or change the label, topic and people.
- **R14** The stale-data check alerts when the last good run is over 36 hours old.
- **R15** `NEWS_2028_ENABLED` turns on the job and API, and is off by default. The page is on with the 2028 view unless
  `VITE_FEATURE_2028_NEWS` is "false".

## Edge cases

- **Polls can't be read:** the people from the last good run are searched too, so one side doesn't lose its names.
- **An article names people from both parties, or of another party:** it goes in the third list.
- **A headline may name someone, but it isn't clear who:** nobody is tagged, no party is guessed, and it goes in the third
  list.
- **Every row is unusable, or none come back:** the run fails, says why, and older articles stay up.
- **Someone leaves the list:** they aren't searched again; their older articles stay.
- **A person who isn't in any article:** the filter answers with empty lists, not an error.

## Out of scope

Senate and House races, article text or images, AI summaries, sentiment, and any effect on a forecast.

## Success

Three daily runs in a row stay within budget. On 200 articles marked by hand, at least 9 in 10 "about the race" labels
are right and at least 9 in 10 real ones are found, for each party.
