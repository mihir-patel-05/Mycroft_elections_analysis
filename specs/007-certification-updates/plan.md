# Plan: Certification updates

## How

- **An entry** is one `ingestion_runs` row (who, when, what) with one `raw_artifacts`, one `certification_events` and one
  `result_snapshots` row per race. No migration: every table exists.
- **The snapshot** copies the count it replaces (or takes the entered race totals), with `certification` set from the race's
  latest entry. Its artifact's metadata holds the last unofficial count, so the read model can give the change without
  another query.
- **It keeps civicAPI's fingerprint** of the numbers behind it, so after an undo or a recount an unchanged feed writes nothing
  and a changed one publishes.
- **Undo** writes an event and a run that names the entry it undoes. Readers skip undone entries (`currentEvent` in
  `final-status.ts`).
- **The guard** is inside the ingestor's publishing transaction, so a pass already running cannot overwrite a certification.
- **The public contract** goes to 1.3.0, additive: `certification` on a result, and `finalStatus.runoff`.
- **Admin** keeps its look. The state panel becomes: the entry form with its preview, final rounds, history with undo, deadline.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | Parties are never read. Candidates list by votes, as before; changes are signed numbers |
| II Numbers from code | The editor types the state's numbers; differences are computed |
| IV Missing is not zero | A blank count is refused; an uncounted unopposed race says so |
| V Source and time, append-only | Every entry needs a link; undo, recount and recertify are new rows |
| VII Privacy | The editor's username is stored with the entry and never served publicly |
| IX One platform | Same API and database |

**Exception:** `ranked_choice_rounds` allows one row per candidate, so saving a final round replaces the rows. The earlier
values are kept in the entry's record, and undo restores them. Making the table itself append-only needs a migration.

## Deploying admin

Its own Dockerfile and nginx, a health address, a script policy, HTTPS-only, and `VITE_API_URL` that works with or without
`https://`. Steps are in `docs/plans/deploy-admin.md`.
