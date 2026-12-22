# 2028 News tab: articles about the presidential race, found through Apify

**Status:** steps 1 and 3 to 5 are built and switched off. The tab says "Pending connection" until Apify is set up. Steps 0 and 2 need the Apify token · **Date:** Dec 22, 2026 · **ID:** F-101, `specs/021-2028-news/`

**To turn it on,** in this order:

1. Add `APIFY_TOKEN` to `backend/.env`, run `npm run test:news-actors`, and choose a scraper.
2. On Railway's `api`: `APIFY_TOKEN`, `APIFY_NEWS_ACTOR_ID`, and the `RESULTS_ARTIFACT_BUCKET` settings if they aren't there yet, since the raw answers are lost on each deploy without them.
3. `npm run sync:news-2028 -- --dry-run` shows what a run would search, its cost and anything still missing.
4. `NEWS_2028_ENABLED=true` on `api`. This starts the daily spending. The first search runs at the next 6:15 AM ET, or by hand with `npm run sync:news-2028`.

## 1. The short version

- **What:** a **News** tab in the 2028 view, at `/2028/news`. It lists news articles that are, or may be, about the 2028 presidential race, with Democratic and Republican coverage side by side.
- **How:** once a day, a job sends about 26 searches to a Google News scraper on Apify. Code cleans the results, matches them to people and parties, labels them, and stores the headline and link. Readers click through to the publisher.
- **Most of the Apify work already exists.** The pre-election Top stories feature has a client, spend caps, cleaning and story grouping (`backend/src/services/news/`). This plan extends it.
- **Cost:** about **$18 to $23 a month** on Apify at the listed prices, with a hard cap of $30, paid from existing Apify credit for now (section 7).
- **AI is optional.** The first version sorts articles with code. A second step can add an AI label for well under $1 a month.

**Out of scope for now:** Senate and House races in 2028, article text, images, AI summaries, sentiment or "who is winning the news" scores, and any effect on the forecast.

## 2. What exists today

Checked in the code and on the live API on Dec 22.

| Piece | State | Use here |
|---|---|---|
| Apify client, with a cost cap on every run (`apify-client.ts`) | Built | Reuse. One fix made (section 4.2) |
| Spend caps (`budget.ts`): last 24 hours, and all time | Built | Reuse, and add a 30-day cap |
| Cleaning and duplicate removal (`normalize.ts`, `domain-rules.ts`) | Built | Reuse. One fix made (section 4.3) |
| Story grouping (`stories.ts`) | Built | Reuse, limited to articles 48 hours apart |
| Top stories: `news_stories`, `/api/news/top`, the `/news` screen | Built, but **switched off in production** (the API answers "News is turned off") | Leave alone. It covers all U.S. politics, keeps 12 stories and deletes the rest each run, and its searches are still about the midterms |
| Who is running: `GET /api/v1/field/2028` | Live, with **18 people: 10 Democrats and 8 Republicans**. All come from polls; nobody has been added in `admin` yet | Decides whose name is searched |
| The 2028 view's tabs (`TABS_2028`) and `VITE_FEATURE_2028` | Live | The new tab goes here |

**Why not just turn on Top stories?** It answers a different question ("what mattered in politics today") and forgets everything after 24 hours. The 2028 race is slow, so this tab needs history. The two feeds share code but keep separate searches, tables, budgets and flags.

## 3. What the reader sees

```
2028 hub | Your map | Primaries | News | Forecast | Scenarios | ...

News about the 2028 race
Articles that are, or may be, about the presidential race. Checked daily.

[Past 7 days v]  [Everyone v]  [All topics v]  [ ] Only articles about 2028

DEMOCRATIC · 14 stories              REPUBLICAN · 11 stories
------------------------------       ------------------------------
Headline from the publisher          Headline from the publisher
Outlet · 3 hr ago · Jane Doe         Outlet · 5 hr ago · John Roe
About 2028 · Polls                   May be related · Campaigns
Also covered by 3 outlets            
[Show more]                          [Show more]

BOTH PARTIES AND THE RACE OVERALL · 6 stories
------------------------------
...

How this list is made · Last checked Dec 22, 6:15 AM ET
```

(The names are placeholders.)

- **Two equal columns**, Democratic then Republican, stacked on a phone. Each shows 20 stories before "Show more". A story about people in both parties, or about the race in general, goes in the third section.
- **Newest first.** There is no "top story", so nothing suggests we rank candidates.
- **Every story has one of two labels**, in words as well as style:
  - **About 2028:** the headline or summary is about the presidential race.
  - **May be related:** it names someone on the list in political news, but doesn't mention the race. For example, a sitting senator's vote on a bill.
- **Both labels show by default**, because the point is to catch articles that *may* matter. "Only articles about 2028" hides the second kind.
- **Filters live in the address** (`?person=jane-doe&days=7`), so a view can be shared.
- **Headline, outlet and time only.** We store the search summary to sort articles but don't show it: that keeps the list easy to scan and republishes less of the publisher's text.

**Empty and broken states** (constitution IV, "missing is not zero"), each worded differently:

| State | What it says |
|---|---|
| Never run | "News hasn't been collected yet." |
| Nothing found for a filter | "No articles found for Jane Doe in the past 7 days." |
| Last run failed or is over 36 hours old | The older list stays, with "Last checked Dec 20. Newer articles may be missing." |
| News switched off on the server | "News isn't connected." |
| Request failed | "News could not be loaded", with Try again |

**Later:** the three newest stories per party on the 2028 hub, and a "News" link beside each person on Primaries.

## 4. How it works

```mermaid
flowchart LR
    F["Who is running<br/>/field/2028"] --> Q["Build searches"]
    Q --> B{"Within<br/>budget?"}
    B -- no --> S["Skip or shrink,<br/>and log it"]
    B -- yes --> A["Apify:<br/>Google News"]
    A --> R["Raw results<br/>to the bucket"]
    R --> N["Clean and<br/>remove duplicates"]
    N --> L["Match people and party,<br/>then label"]
    L --> D[("Articles<br/>and labels")]
    D --> API["/api/v1/news/2028"]
    API --> UI["News tab"]
```

### 4.1 The searches

They are built by code from the list of who is running, so they follow `admin` with no code change.

| Kind | Template | Count today |
|---|---|---|
| Each person (nominee, declared, exploring or polled) | `"Jane Doe" (2028 OR presidential) when:1d` | 18 |
| Each party, in identical words | `2028 Democratic presidential primary` and `2028 Republican presidential primary`; `Democratic nominee 2028` and `Republican nominee 2028` | 4 |
| The race overall | `2028 presidential election`, `2028 presidential poll`, `2028 primary calendar`, `2028 convention` | 4 |
| **Total** | | **26** |

- **Every search gets the same limit:** 12 results. If money is short, every search shrinks equally. No person or party is dropped first.
- **More people means more searches.** With 10 Democrats and 8 Republicans, the Democratic side gets 10 name searches and the Republican side 8. The page says so in "How this list is made" and doesn't compare the two counts.
- **People who withdrew or said no** aren't searched. Their older articles stay.
- **Missed days are caught up.** The window is the number of days since the last good run, up to 7. The cleaning step drops anything over 24 hours old by default, so it gets the same window.
- **Existing rule this changes:** Top stories never searches for a candidate by name. This feed has to. The safeguard is one template for everyone, with names from a public list.

### 4.2 Choosing the Apify scraper

Apify runs scrapers ("actors") written by outside developers. The first draft listed four that almost nobody uses. Apify's public API shows better ones. These four go into the test, read on Dec 22:

| Actor | Per 1,000 articles, with real links | Users, last 30 days | Runs that succeeded, last 30 days |
|---|---|---|---|
| `automation-lab/google-news-scraper` | $2.50 | 283 | 23,989 of 24,058 |
| `data_xplorer/google-news-scraper-fast` | $4.00 | 579 | 59,362 of 59,458 |
| `memo23/google-news-scraper` | $1.90 | 54 | 2,803 of 2,807 |
| `nexuscortex/google-news-scraper` | $1.50 | 1 | 16 of 16 |

Prices are for Apify's free tier, the dearest. Some add up to half a cent per run.

1. **Test before choosing:** `npm run test:news-actors` in `backend/`. It sends every actor the same 26 searches, 6 results each.
   - Without `--run` it only prints the searches and costs.
   - With `--run` it needs `APIFY_TOKEN` in `backend/.env` and stops at $2.
   - It saves the raw rows, a report, and a spreadsheet of articles to mark by hand, in `backend/.local/news-actor-test/`.
2. **To pass,** at least 95% of an actor's rows must have a real publisher link, a headline and a time, come from the past day, and say which search found them. No search may go over its limit.
3. **Among those that pass, choose on** relevance (marked by hand), then how widely it is used, then price. Avoid nexuscortex unless the others fail: with one user, it could vanish.
4. **Rerun the winner** with `--template=strict`, which searches for `(2028 OR "presidential run" OR "presidential primary")`, and keep whichever finds more relevant articles.
5. **Write down the runner-up's settings.** The actor is a setting (`APIFY_NEWS_ACTOR_ID`), so switching needs no code.

**Fixed with the test:** each actor names its per-search limit differently, and that number used to be typed into `APIFY_NEWS_INPUT_JSON`, so it stayed the same when the budget shrank a run. Code now fills in `$MAX_PER_QUERY`.

### 4.3 Cleaning and matching

- **Clean** with the existing code: real publisher links only, tracking codes removed, duplicates merged. Social media, press-release wires, and party and official sites are dropped. Add campaign sites ending in "forpresident" to that list.
- **Fixed with the test:** `normalize.ts` read the search only from `query` or `searchQuery`. It now knows the other names actors use. The matching below needs it.
- **Match people** in the headline and summary:
  - A full name always counts.
  - A last name alone counts only if that person's own search found the article. "Kelly", "Harris" and "Booker" are common names.
  - People with a suffix ("Donald Trump Jr.") need the full name, so articles about their father don't match.
  - A short, reviewed list in the code holds nicknames such as "AOC".
- **Party** comes from the people matched. If nobody matched, it comes from party words, and only when one party is named. Otherwise the article goes in the third section.

### 4.4 Labelling

**Step one, code only:**

1. **About 2028:** mentions "2028" or a clear phrase such as "presidential primary", "presidential bid", "run for president" or "White House run".
2. **May be related:** otherwise, names a listed person and uses political words (the existing `looksPolitical` check).
3. **Not related:** everything else. It is stored but never shown, so we can measure mistakes.

**Step two, optional AI (Claude Haiku 5.5).** It reads the headline and summary and returns codes only: one of the three labels, a topic, and whether it is opinion. It writes no text, so labels can publish without review (constitution VI.4). The page then says "Sorted by AI". If the AI is off, fails or runs over budget, the code label stands.

**Add the AI only if step one is measurably weak.** Hand-label 200 real articles, half from each party's searches. If more than 1 in 10 "About 2028" labels are wrong, or more than 1 in 10 real 2028 articles are missed, turn step two on. Compare the error rates for the two parties, and fix any gap before launch.

**Fixing mistakes:** `admin` gets a list of recent articles with "Hide" and "Change label". Each change is saved as a new label with who made it, and nothing is overwritten.

## 5. Storage and API

One additive migration, with two tables:

| Table | Holds |
|---|---|
| `election_news_articles` | One row per article: ID (hash of the link), cycle, headline, summary (300 characters at most), outlet, link, publish time, first seen, and links to its `IngestionRun` and `RawArtifact` |
| `election_news_labels` | Append-only: article, label, topic, opinion flag, people (keys from the field), parties, who or what set it (code, AI or admin) and its version. The newest row wins |

- **Raw results** go to the existing bucket under `raw/apify-news/` before parsing, using the results feed's `artifact-store.ts`. The constitution requires this. Top stories skipped it to save space in October.
- **Size:** at 200 articles a day and about 1.5 KB each, roughly 110 MB a year on a 5 GB volume.
- **Articles are kept,** so a later forecast page can link a change to that week's news (F-90).

**`GET /api/v1/news/2028`**, in the usual `{ data, meta }` envelope, cached as `standard`:

- Filters: `days` (1, 7 or 30), `person`, `topic`, `about=2028`.
- Answers with `democratic`, `republican` and `overall` lists of stories. Each story has a headline, outlet, link, time, label, topic, people and "also covered by".
- `meta` carries the last check, the source, and limitations such as "The last run was cut short by the budget."
- Links open the publisher's page in a new tab. Nothing about the reader is sent to Apify.

## 6. Running it

- **Schedule:** 6:15 AM ET daily, with its own lease so runs never overlap. It starts inside `api`, like the other scheduled jobs, and moves out with them before the public release (`Phase_dev.md`).
- **By hand:** `npm run sync:news-2028`, with `--dry-run` to print the searches and estimated cost without calling Apify.
- **Alert:** the stale-data check reports when the last good run is over 36 hours old.

| Setting | Default | Purpose |
|---|---|---|
| `NEWS_2028_ENABLED` | `false` | The job and the API |
| `VITE_FEATURE_2028_NEWS` (on `web`) | on | The tab. It says "Pending connection" until the settings above and below are in place |
| `NEWS_2028_SYNC_CRON` | `15 6 * * *` | Schedule |
| `NEWS_2028_RESULTS_PER_QUERY` | `12` | Same for every search |
| `NEWS_2028_DAILY_BUDGET_USD` / `NEWS_2028_MONTHLY_BUDGET_USD` | `0.95` / `30` | Spend caps |
| `NEWS_2028_AI_ENABLED` | `false` | Step two of labelling |
| `APIFY_TOKEN`, `APIFY_NEWS_ACTOR_ID`, `APIFY_NEWS_INPUT_JSON`, `APIFY_PRICE_PER_1000_USD` | existing | Shared with Top stories |

## 7. Cost

At $1.90 (memo23) to $2.50 (automation-lab) per 1,000 articles, over 30 days, if every search returns its limit:

| Option | Results a day | Apify a month |
|---|---|---|
| **Small:** daily, 4 per search | 104 | $5.90 to $7.80 |
| **Recommended:** daily, 12 per search | 312 | **$17.80 to $23.40** |
| Twice a day, 12 per search | 624 | $35.60 to $46.80; needs a higher cap |

- **These replace the first draft's $11 to $14,** which used the prices of scrapers with one or two users. data_xplorer, the most used, would cost about $37 a month. Many searches will find fewer than 12 articles a day, so the real bill should be lower; the test shows by how much.
- **If the field grows to 30 people,** a run needs 38 searches. The daily cap then trims each to about 8 results instead of raising the bill.
- **Existing credit pays for it.** The owner confirmed on Dec 22 that the Apify credit from October ($205 then) is still there. If all of it is left, it covers the recommended option for about 9 to 11 months. Write down the exact balance and any expiry date at step 0.
- **When the credit runs out,** neither option fits the free plan's $5 a month. Apify's cheapest paid plan is $19 a month with $19 of usage.
- **AI labels:** about 1 cent a day at Haiku 5.5's $0.10 and $0.50 per million tokens.
- **Backstop:** also set a monthly limit in the Apify console, in case our own cap has a bug.

## 8. Risks

| Risk | What we do |
|---|---|
| **Legal.** Scraping Google may break its terms. A U.S. court dismissed Google's copyright-circumvention case against the scraping company SerpApi in July 2026, but reports differ on whether Google can refile, and it doesn't settle publishers' rights | Show only headline, outlet, time and link. Never fetch article text or images. Remove an outlet on request. Read Apify's and the actor's terms, and get legal advice before the public release |
| **The actor breaks or vanishes** | Alert, keep the older list up with its date, and switch to the runner-up |
| **Looking biased** | Same template, limit, wording and layout for both parties; no ranking; per-party error rates checked before launch. Outlets are never filtered by ideology |
| **Wrong person or irrelevant articles** | The matching rules in 4.3, the "May be related" label, and the admin list |
| **Polls decide whose news we collect** while `admin`'s list is empty | Add declared candidates in `admin`. They are searched from the next run |
| **Hostile text in a headline** aimed at the AI | Headlines go in as marked data, and the AI can only answer with fixed codes, which code checks |

## 9. Build order

Each step is one PR into `Mycroft_post_election_branch`, after `/speckit-specify` through `/speckit-analyze`.

| # | Step | Done when |
|---|---|---|
| 0 | **Test the actors**, and note the Apify balance and expiry date | An actor passes 4.2, and its true price is known |
| 1 | **Collect:** searches, the 30-day cap, tables, bucket copy, job, code labels | Three daily runs in a row succeed within budget, and a rerun adds no duplicates |
| 2 | **Check the labels** on 200 articles | Error rates are written down for each party, and AI is decided yes or no |
| 3 | **Show:** the API, the tab, every empty state, the status line, the "How this list is made" note | It works on a phone and by keyboard, and swapping the party names changes nothing else |
| 4 | **Correct:** the admin list and the stale-data alert | A hidden article leaves the page within the cache time (minutes) |
| 5 | **Optional:** AI labels, the hub card, links from Primaries | Only if step 2 calls for AI, or the tab proves useful |

**Start collecting (step 1) before building the page.** Google News searches are for recent articles, so days we miss may be hard to recover, and step 2 needs real data.

**Tests to add:**

- Search building: both parties get identical templates.
- Budget shrinking, person matching (suffixes, common last names) and label rules.
- Cleaning, against a saved real payload from the chosen actor.
- The API's contract and each empty state.

New backend test files go in `test:results`. The new tab changes the fixed tab list in `tabs.test.ts`, adds a line to `e2e/tests/pages.spec.ts`, and updates R2 in `specs/017-2028-view/spec.md`.

## 10. Decisions for you

| # | Question | My recommendation |
|---|---|---|
| 1 | ~~How much to spend?~~ **Settled Dec 22:** the October credit is still there, so start on the recommended option (daily, 12 per search). The price is now $18 to $23 a month, not the $11 to $14 first given | Done |
| 2 | **Show "May be related" by default?** | Yes, labelled, with the switch to hide it |
| 3 | **Show the search summary under each headline?** | No, for the reasons in section 3. Top stories does show it, so choose one rule before the public release |
| 4 | **Where does this fall in the order?** | Collection (step 1) soon, the page after it. It has a row in `PLAN.md` section 0.4 and still needs the F-101 ID in `06-features.md` |
| 5 | **What happens to the old Top stories feed?** | Leave it off. If you want it back, its midterm searches need replacing first |

## Sources

Read Dec 22, 2026. Prices change, so check them again at step 0.

- Apify actors, from Apify's public API (`api.apify.com/v2/acts/…`): [automation-lab](https://apify.com/automation-lab/google-news-scraper), [data_xplorer](https://apify.com/data_xplorer/google-news-scraper-fast), [memo23](https://apify.com/memo23/google-news-scraper), [nexuscortex](https://apify.com/nexuscortex/google-news-scraper)
- [Apify pricing](https://apify.com/pricing)
- [Claude Haiku 5.5 pricing](https://platform.claude.com/docs/en/models/haiku-5-5/overview)
- Google v. SerpApi (news coverage, not the order itself): [Search Engine Journal](https://searchenginejournal.com/court-dismisses-googles-dmca-claims-against-serpapi/583033), [MediaPost](https://www.mediapost.com/publications/article/419346/judge-sides-against-google-in-scraping-battle-with.html)
- In this repo: `docs/plans/news-agents.md` (the pre-election news plan), `specs/016-presidential-field/`, `specs/017-2028-view/`, `.specify/memory/constitution.md`
