# Tasks: News about the 2028 race

- [x] T1 Tables for articles and their labels, and the settings
- [x] T2 The 30-day spend cap, and searches that cover missed days, with tests
- [x] T3 Matching people and parties, and the label rules, with tests that swap the parties
- [x] T4 The daily job, its command, schedule and lease, with database tests using a fake scraper
- [x] T5 The optional AI label with its own cap, tested against a fake model
- [x] T6 `GET /api/v1/news/2028`, with contract and database tests
- [x] T7 The News tab and its states, the hub's short list, and links from Primaries
- [x] T8 The admin's list, corrections and run history
- [x] T9 The stale-data alert
- [x] T10 `npm run check:news-labels`, to measure the label rules

Waiting for the owner's Apify token:

- [ ] T11 Run `npm run test:news-actors` and choose a scraper. Note the Apify credit left and when it expires
- [ ] T12 Save a real answer from it, and test the parser on that
- [ ] T13 Turn on the daily search: three good runs in a row, within budget
- [ ] T14 Mark about 200 articles by hand. Wrong and missed labels are at most 1 in 10 for each party, or the rules are
  fixed first
- [ ] T15 Decide whether to turn on the AI label
