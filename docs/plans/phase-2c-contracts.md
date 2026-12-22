# Phase 2C contracts: what the first five pieces agree on

Written Dec 21, 2026, so the parts of Phase 2C that need no forecast can be built in parallel (`phase-2c-implementation.md` section 10). The conventions in `phase-2-contracts.md` still hold: null means unknown, never 0; every number has a source and a time; margins are Democratic minus Republican.

## Rules for this build

- **No forecast, anywhere.** No win chances, no predicted margins, no "likely" colours from us. Where one would go, use `<ComingSoon />` (`CODE/src/features/whitehall/forecast/ComingSoon.tsx`): "Forecasting features will be released soon".
- **A pick is a prediction of the result, never the user's own vote.** Picks live in the link and the browser. Nothing is sent to the server.
- **Both parties get the same treatment:** same wording, same order rules, same size. Candidates are alphabetical by last name.
- **Never invent a fact.** A date, seat holder or delegate count we can't source is shown as "not set yet".

## Addresses

In `PATHS` (`CODE/src/features/whitehall/paths.ts`). `VITE_FEATURE_2028` set to "false" removes them all.

| Screen | Address | This build |
|---|---|---|
| 2028 hub | `/2028` | Built |
| Your map | `/2028/map` | Built |
| Primaries | `/2028/primaries` | Built |
| News | `/2028/news` | Built. "Pending connection" until Apify is set up (`specs/021-2028-news/`) |
| Forecast, Scenarios, Paths to 270, Signal board, Track record, Election night 2028 | `/2028/forecast`, `/scenarios`, `/paths`, `/signals`, `/track-record`, `/night` | "Released soon" page |

## Reads and writes

**`GET /api/v1/field/2028`** answers `FieldData` (`CODE/src/features/whitehall/api/types.ts`), in the `{ data, meta }` envelope, cached as `short`. Admin statuses map to lower case; `DECLINED` people are left out, and also hide the same person in polls.

**`GET /api/v1/news/2028`** and **`/api/admin/election-news`**: see `backend/src/features/election-news/contracts.ts`.

**`/api/admin/presidential-field`**, behind the admin login:

| Call | Does |
|---|---|
| `GET /?cycle=2028` | Every row, declined included, with notes and who changed it |
| `POST /` | Adds one. Needs name, party, status and source link |
| `PATCH /:id` | Changes any field except `key` and `cycle` |
| `DELETE /:id` | Removes one added by mistake |
| `GET /suggestions?cycle=2028` | People who filed with the FEC for president, not yet on the list. Suggestions only |

**`GET /api/polls/primaries`** answers `{ data: PrimaryPolls }`:

```ts
interface PrimaryPolls {
  cycle: 2028;
  /** One per party and place that has polls: national first, then states by code. */
  series: Array<{
    party: "D" | "R";
    /** Null is national. */
    state: string | null;
    /** Every stored poll in the series, not only the ones listed. */
    total: number;
    /** The newest 10, newest first. */
    polls: Array<{
      id: string; pollster: string; startDate: string | null; endDate: string; sampleSize: number | null;
      population: "LV" | "RV" | "A" | "V" | "UNKNOWN"; partisan: string | null; url: string | null;
      /** As the pollster reported them, highest first. */
      answers: Array<{ choice: string; pct: number }>;
    }>;
  }>;
  /** When a sync last succeeded, or null. */
  syncedAt: string | null;
  attribution: { text: string; url: string; licenseUrl: string };
}
```

**In the polls database,** a primary poll is a `polls` row with `poll_type = 'presidential-primary'`, `subject` as VoteHub writes it ("2028 Democratic", "2028 New Hampshire Democratic"), `state` null when national, `race_code` null, and `status = PUBLISHED`. Its people are in `poll_answers`.

## Who owns what

| Spec | Owns |
|---|---|
| `016-presidential-field` | `backend/src/features/presidential-field/`, its two route files, `admin-dashboard/` |
| `017-2028-view` | `CODE/src/features/whitehall/shell/`, `CODE/src/features/whitehall/hub2028/`, `screens/Hub2028Screen.tsx`, `screens/PrimariesScreen.tsx`, `screens/ForecastSoonScreen.tsx`, `whitehall.css`, `e2e/` |
| `018-your-map` | `CODE/src/features/whitehall/yourMap/`, `screens/YourMapScreen.tsx`; the 2028 Senate seat list in `CODE/src/features/whitehall/seats2028.ts`, which 017 also reads |
| `019-forecast-inputs` | `backend/src/config/env.ts` (the market list), `backend/src/services/kalshi/`, `backend/src/features/history/`, `backend/src/scripts/import-past-results.ts`, `CODE/scripts/build-past-results.mjs`, `CODE/public/data/past-results/` |
| `020-national-polls` | `backend/src/services/polls/`, `backend/src/routes/polls.routes.ts`, `backend/prisma/polls/`, `backend/src/services/signal-archive/`, `CODE/src/features/polls/`, `CODE/src/features/whitehall/home/` |

`PLAN.md`, `Phase_2C.md`, `paths.ts`, `api/types.ts`, `api/client.ts`, `featureFlags.ts`, `backend/prisma/schema.prisma` and `forecast/ComingSoon.tsx` are shared and already set. New backend test files are added to `test:results` in `backend/package.json`; conflicts there are settled by keeping every file.
