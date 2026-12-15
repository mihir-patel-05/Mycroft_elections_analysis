# Mycroft (Whitehall first)

Mycroft is a suite of tools for U.S. political and policy analysis. Its first app is **Whitehall**, the U.S. election analysis tool: results, maps, swing, election-night replay and the signal scorecard. Whitehall was the War Room in the pre-election site, VoteInformed, and older code and docs still use those names. Everything runs on Railway, in the "Mycroft" project.

- **Start here:** [docs/README.md](docs/README.md), the reading order for every doc
- **The plan:** [PLAN.md](PLAN.md) §0, and the build phases in [Phase_dev.md](Phase_dev.md)
- **Map data sources and licensing:** [CODE/public/geo/SOURCES.md](CODE/public/geo/SOURCES.md)

| Path | What it is |
|---|---|
| `CODE/` | Whitehall, the public web app (React and Vite) |
| `admin-dashboard/` | Admin web app |
| `backend/` | Express API, sync jobs, and the Prisma database schema |
| `e2e/` | Browser smoke tests run in CI |
| `ops/` | Operations scripts |
| `docs/` | Plans, prototypes, reviews and the archive |

Run locally with `docker compose up`, which starts Postgres, the API, the web app, and the admin app.

Work happens on `Mycroft_post_election_branch`; see [CLAUDE.md](CLAUDE.md).
