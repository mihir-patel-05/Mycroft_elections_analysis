import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTORS, reportMarkdown, reviewCsv, runCap, scoreActor, searchFor, testActors, type ActorEntry } from './actor-test.js';
import { buildActorInput, NewsSearchError, type NewsSearchClient, type NewsSearchRequest } from './apify-client.js';
import { planRun } from './budget.js';
import { itemQuery } from './normalize.js';
import { buildElectionSearches, type SearchPerson } from './queries-2028.js';

const NOW = new Date('2026-12-22T15:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
// Fictional people.
const person = (name: string, party: 'D' | 'R' | 'O', status: SearchPerson['status'] = 'polled'): SearchPerson => ({
  key: name.toLowerCase().replace(/ /g, '-'), name, party, status,
});
const FIELD = [person('Jane Example', 'D'), person('John Sample', 'R'), person('Pat Gone', 'R', 'withdrawn')];
const SEARCHES = buildElectionSearches(FIELD);

/** Rows as a good actor returns them: `each` for every search. */
const goodRows = (each: number) => SEARCHES.flatMap((search, s) => Array.from({ length: each }, (_, n) => ({
  title: `Presidential primary story ${s} ${n} - Outlet`, url: 'https://news.google.com/rss/articles/x', publisherUrl: `https://outlet${s}.example/story-${n}`,
  source: 'Outlet', publishedAt: hoursAgo(n + 1), query: search.query.replace(' when:1d', ''),
})));

test('2028 searches: one template for everyone, the same words for both parties, nobody who withdrew', () => {
  assert.equal(SEARCHES.length, 2 + 4 + 4);
  assert.equal(SEARCHES[0].query, '"Jane Example" (2028 OR presidential) when:1d');
  assert(!SEARCHES.some((search) => search.query.includes('Pat Gone')));
  // Swapping the party labels changes nothing else.
  const words = (party: 'D' | 'R') => SEARCHES.filter((search) => search.party === party)
    .map((search) => search.query.replace(/Democratic|Republican/, 'PARTY').replace(/Jane Example|John Sample/, 'NAME'));
  assert.deepEqual(words('D'), words('R'));
  assert(buildElectionSearches(FIELD, { days: 3 }).every((search) => search.query.endsWith(' when:3d')));
  assert.match(buildElectionSearches(FIELD, { template: 'strict' })[0].query, /"presidential run"/);
});

test('every actor is sent all the searches, its own limit field, and no unfilled placeholder', () => {
  const request: NewsSearchRequest = { queries: SEARCHES.map((search) => search.query), maxItemsPerQuery: 7, maxItems: 70, maxChargeUsd: 1 };
  for (const actor of ACTORS) {
    const input = buildActorInput(request, actor.input);
    assert(!JSON.stringify(input).includes('$'), actor.id);
    assert.equal(Object.values(input).filter((value) => value === 7).length, 1, `${actor.id}: one limit per search`);
    assert.equal(Object.values(input).filter((value) => Array.isArray(value) && value.length === SEARCHES.length).length, 1, `${actor.id}: the searches`);
  }
});

test('missed days: each actor searches a window that covers them, under its own name for it', () => {
  const input = (days: number | undefined, overrides: Record<string, unknown>) =>
    buildActorInput({ queries: ['q'], maxItemsPerQuery: 1, maxItems: 1, maxChargeUsd: 1, days }, overrides);
  const overrides = { timeframe: { $BY_DAYS: { 1: 'last_day', 7: 'last_week' } } };
  assert.equal(input(undefined, overrides).timeframe, 'last_day');
  assert.equal(input(1, overrides).timeframe, 'last_day');
  assert.equal(input(2, overrides).timeframe, 'last_week');
  assert.equal(input(30, overrides).timeframe, 'last_week', 'the longest one it has');
  assert.equal(input(3, {}).timeframe, '3d');
  assert.deepEqual(input(1, { region: { country: 'US' } }).region, { country: 'US' }, 'other objects are sent as they are');
});

test('caps: the 30-day one is named when it stops a run, and a run needs one result per search', () => {
  const plan = (spend: { last24hUsd: number; totalUsd: number }) => planRun({
    wantedItems: 312, pricePer1000Usd: 2.5, limits: { dailyUsd: 0.95, totalUsd: 30 }, spend, minItems: 26, totalName: '30-day',
  });
  assert.deepEqual([plan({ last24hUsd: 0, totalUsd: 0 }).maxItems, plan({ last24hUsd: 0, totalUsd: 0 }).maxChargeUsd], [312, 0.936]);
  assert.equal(plan({ last24hUsd: 0.85, totalUsd: 1 }).maxItems, 33, 'enough for one each, so it runs');
  assert.match(plan({ last24hUsd: 0, totalUsd: 29.99 }).reason!, /The 30-day news budget has \$0\.01 left, enough for 3 results \(minimum 26\)/);
});

test('the search a row came from is read from each actor\'s own field', () => {
  assert.equal(itemQuery({ query: 'a' }), 'a');
  assert.equal(itemQuery({ queryOrTopic: 'b' }), 'b');
  assert.equal(itemQuery({ feedName: 'c' }), 'c');
  assert.equal(itemQuery({ metadata: { keyword: 'd' } }), 'd');
  assert.equal(itemQuery({ query: '', metadata: null }), null);
  assert.equal(searchFor('"jane example"  (2028 OR presidential)', SEARCHES), SEARCHES[0]);
  assert.equal(searchFor('Search: 2028 convention when:1d', SEARCHES)?.query, '2028 convention when:1d');
  assert.equal(searchFor('something else', SEARCHES), null);
});

test('a good actor passes, and each fault fails its own check', () => {
  const failed = (rows: unknown[], perQuery = 3) => scoreActor(rows, SEARCHES, perQuery, NOW).checks.filter((check) => !check.ok).map((check) => check.name);
  const good = scoreActor(goodRows(3), SEARCHES, 3, NOW);
  assert.equal(good.passed, true, JSON.stringify(good.checks));
  assert.equal(good.articles.length, 30);
  assert.equal(good.mentionRace, 30);
  assert.deepEqual(good.emptySearches, { D: 0, R: 0, other: 0 });

  assert.deepEqual(failed(goodRows(3).map((row) => ({ ...row, publisherUrl: undefined }))), ['Real link, headline and time', 'From the past day']);
  assert.deepEqual(failed(goodRows(3).map((row) => ({ ...row, publishedAt: hoursAgo(72) }))), ['From the past day']);
  assert.deepEqual(failed(goodRows(3).map((row) => ({ ...row, query: undefined }))), ['Says which search found it', 'At most 3 per search']);
  assert.deepEqual(failed(goodRows(3), 2), ['At most 2 per search']);
  assert.deepEqual(failed(goodRows(3).slice(0, 5)), ['Enough rows to judge']);
  assert.equal(scoreActor([], SEARCHES, 3, NOW).passed, false);
});

test('repeats and sites we leave out do not count against an actor, and empty searches are counted by party', () => {
  const rows = goodRows(3);
  const mixed = [...rows, { ...rows[0], query: SEARCHES[5].query }, { ...rows[1], publisherUrl: 'https://www.youtube.com/watch?v=1', query: SEARCHES[6].query }];
  const score = scoreActor(mixed, SEARCHES, 4, NOW);
  assert.equal(score.passed, true, JSON.stringify(score.checks));
  assert.equal(score.articles.length, 30);
  const noSample = scoreActor(rows.filter((row) => !row.query.includes('John Sample')), SEARCHES, 3, NOW);
  assert.deepEqual(noSample.emptySearches, { D: 0, R: 1, other: 0 });
});

test('spending: runs stop at the limit, a failed run counts in full, and results are saved as they arrive', async () => {
  const actor = (id: string): ActorEntry => ({ id, pricePer1000Usd: 10, startUsd: 0, input: {} });
  const cap = runCap(actor('a'), SEARCHES.length, 3); // 30 rows at $0.01, plus 20%
  assert.equal(cap, 0.36);
  const asked: NewsSearchRequest[] = [];
  const saved: string[] = [];
  const client = (id: string): NewsSearchClient => ({
    actorId: id,
    async search(request) {
      asked.push(request);
      if (id === 'breaks') throw new NewsSearchError('Apify run r1 ended FAILED', 'r1');
      return { items: goodRows(3), actorId: id, runId: 'r', status: 'SUCCEEDED', costUsd: 0.001 };
    },
  });
  const outcomes = await testActors({
    actors: ['breaks', 'works', 'too-much'].map(actor), searches: SEARCHES, perQuery: 3, maxUsd: 1,
    clientFor: ({ id }) => client(id), onResult: async (outcome) => { saved.push(outcome.actor.id); }, now: () => NOW, log: () => {},
  });
  assert.deepEqual(outcomes.map((outcome) => outcome.status), ['failed', 'done', 'skipped']);
  assert.equal(outcomes[0].countedUsd, 0.36);
  // Apify's figure may leave out the per-article charge, so the listed price counts when it is higher.
  assert.equal(outcomes[1].countedUsd, 0.3);
  assert.match(outcomes[2].reason!, /only \$0\.34 of the \$1\.00 limit is left/);
  assert.equal(asked.length, 2);
  assert(asked.every((request) => request.maxChargeUsd === cap && request.maxItems === 30));
  assert.deepEqual(saved, ['breaks', 'works']);

  const report = reportMarkdown(outcomes, { searches: SEARCHES.length, perQuery: 3, template: 'broad', at: NOW });
  assert.match(report, /\| works \| Passed \| 30 \|/);
  assert.match(report, /\| too-much \| Skipped \|/);
  assert.equal(reviewCsv(outcomes).trim().split('\n').length, 31);
});

test('a headline cannot run as a spreadsheet formula', () => {
  const rows = [{ ...goodRows(1)[0], title: '=HYPERLINK("https://bad.example") presidential race' }];
  const score = scoreActor(rows, SEARCHES, 3, NOW);
  const csv = reviewCsv([{ actor: ACTORS[0], status: 'done', seconds: 1, countedUsd: 0, result: null, score }]);
  assert(csv.includes('"\'=HYPERLINK(""https://bad.example"") presidential race"'));
});
