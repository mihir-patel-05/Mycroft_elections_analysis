# Plan: News about the 2028 race

## How

- **`services/news/`** (exists, shared with Top stories): the Apify client, caps, cleaning, story grouping, and the 2028 searches.
- **`features/election-news/`** (new, `backend/src/`):
  - `contracts.ts`: stored run details, the route's answer, and the admin's requests
  - `match.ts`, `label.ts`: who an article names, and the rules that label it. Pure
  - `sync.ts`, `run.ts`: one run, and the same run with real settings under its lease
  - `read.ts`, `admin.ts`: the page's lists, and the admin's list and changes
- **`agents/election-news-labels.ts`:** the optional AI label.
- **Tables:** `election_news_articles`, and `election_news_labels`, which only grows.
- **`hub2028/news/`** (`CODE/`): the tab, its filters in the address, and the hub's short list.
- **Admin:** one panel in `admin-dashboard/`.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | One template and limit for every name, the same words for both parties, equal columns, newest first, people by last name. Tests swap the parties |
| II Numbers from code | The AI returns codes. Every count on the page is counted by code |
| IV Missing is not zero | Five separate empty states; an unjudged opinion flag is null |
| V Source and time | Each article links to its publisher, its run and the stored answer. Labels are added, never changed |
| VI AI logged | `agent_runs`; headlines go in as marked data; tags may publish without review (VI.4) |
| VII Privacy | Nothing about a reader is sent to Apify |
| Paid APIs | Apify: 24 hours and 30 days. AI: 24 hours |
| Jobs | **Exception:** the search starts inside `api`, like the other scheduled jobs, and moves out with them before the public release |

## Risks

- **No scraper has been chosen.** The four in `actor-test.ts` have built-in input, from their published fields. None has
  been run. The parser needs a saved real answer from the chosen one before launch.
- **The label rules are untested on real articles.** `npm run check:news-labels` measures them.
