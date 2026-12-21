# Tasks: National polls

- [x] T1 Migration on the polls schema
- [x] T2 Parser for the four poll types and VoteHub's averages, tested on saved real records
- [x] T3 Sync, duplicates rule, and guards for race reads and admin review; database tests
- [x] T4 `/api/polls/national` from the database, `/api/polls/primaries`, `/api/polls/national/trends`
- [x] T5 Daily refresh of VoteHub's averages
- [x] T6 National rows in `signal_archive`
- [x] T7 National polls pane, each state tested
- [x] T8 One real sync into a local database: counts match VoteHub's totals, and a second run changes nothing

## Owner steps

1. Deploy `api`. The pre-deploy command runs the migration; no new variable is needed.
2. Wait for the next sync (20 past every third hour), or run `npm run sync:polls`. The first one also backfills VoteHub's averages.
3. Check `GET /api/admin/polls/status`: the last `votehub` and `votehub-averages` runs should say `SUCCEEDED`.
4. After noon New York time, check that `signal_archive` has `US-NATIONAL` rows for the day.
5. Give this feature an ID in `PLAN.md` section 0.4.
