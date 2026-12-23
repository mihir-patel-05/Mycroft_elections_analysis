import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { PrismaClient } from '@prisma/client';
import { ApifyApiError } from 'apify-client';
import type { LabelClient } from '../../agents/election-news-labels.js';
import { NewsSearchError, type NewsSearchClient, type NewsSearchRequest } from '../../services/news/apify-client.js';
import type { SearchPerson } from '../../services/news/queries-2028.js';
import type { ArtifactStore } from '../election-results/artifact-store.js';
import { RunMetadataSchema } from './contracts.js';
import { daysToCover, NEWS_2028_LEASE_MS, syncElectionNews, waitForDailyCap, type ElectionNewsSyncOptions } from './sync.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const SOURCE_KEY = 'apify-google-news-2028-sync-test';
const ADMIN = 'news-2028-sync-test';
/** Years before any other test's rows, so agent runs made here fall in nobody else's 24 hours. */
const NOW = new Date('2020-12-22T11:15:00Z');
const HOUR = 3_600_000;
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

// Fictional people. Three names, one of them withdrawn, make 2 + 4 + 4 = 10 searches.
const person = (name: string, party: 'D' | 'R', status: SearchPerson['status'] = 'polled'): SearchPerson => ({ key: name.toLowerCase().replace(/ /g, '-'), name, party, status });
const JANE = person('Jane Example', 'D');
const JOHN = person('John Sample', 'R');
const FIELD = [JANE, JOHN, person('Pat Gone', 'R', 'withdrawn')];
const SEARCHES = 10;

const row = (slug: string, title: string, options: { query?: string; hours?: number; now?: Date } = {}) => ({
  title, publisherUrl: `https://news-sync-test.example/${slug}`, source: 'Test Outlet', query: options.query ?? '2028 presidential election',
  publishedAt: new Date((options.now ?? NOW).getTime() - (options.hours ?? 3) * HOUR).toISOString(),
});
const rows = (now = NOW) => [
  row('run', 'Jane Example weighs a 2028 presidential run', { query: 'Search: "Jane Example" (2028 OR presidential)', now }),
  row('gone', 'Pat Gone will not back anyone in the 2028 presidential primary', { now }),
  row('bakery', 'Local bakery wins a prize for its bread', { now }),
];

function fakeSearch(answer: unknown[] | Error, costUsd: number | null = 0.05, status = 'SUCCEEDED') {
  const requests: NewsSearchRequest[] = [];
  const client: NewsSearchClient = {
    actorId: 'test/google-news',
    async search(request) {
      requests.push(request);
      if (answer instanceof Error) throw answer;
      return { items: answer, actorId: 'test/google-news', runId: `run-${Math.random()}`, build: '1.2.345', status, costUsd };
    },
  };
  return { client, requests };
}

function fakeStore() {
  const files = new Map<string, Buffer>();
  const store: ArtifactStore = { describe: 'memory', put: async (name, gzipped) => { files.set(`test:${name}`, gzipped); return `test:${name}`; } };
  return { store, files };
}

test('days: 7 the first time, one for a daily run a little early or late, and never a gap', () => {
  const after = (hours: number) => daysToCover(NOW, later(hours));
  assert.equal(daysToCover(null, NOW), 7);
  assert.deepEqual([1, 23, 24, 25.5].map(after), [1, 1, 1, 1]);
  // 34 hours is nearer to one day than two, but one day would leave 8 hours unsearched.
  assert.deepEqual([34, 48.1, 72, 24 * 30].map(after), [2, 2, 3, 7]);
});

describe('one run of 2028 news, with a database', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const mine = { ingestionRun: { source: { key: SOURCE_KEY } } };

  const clean = async () => {
    await db.electionNewsArticle.deleteMany({ where: mine });
    await db.ingestionRun.deleteMany({ where: { source: { key: SOURCE_KEY } } });
    await db.dataSource.deleteMany({ where: { key: SOURCE_KEY } });
    await db.agentRun.deleteMany({ where: { agent: 'ELECTION_NEWS_LABELS', startedAt: { lt: new Date('2021-02-01') } } });
    await db.presidentialCandidate.deleteMany({ where: { createdBy: ADMIN } });
  };
  beforeEach(clean);
  after(async () => {
    await clean();
    await db.$disconnect();
  });

  const sync = (search: NewsSearchClient, overrides: Partial<ElectionNewsSyncOptions> = {}) => syncElectionNews(db, {
    search, store: fakeStore().store, field: async () => ({ people: FIELD, pollsUnreadable: false }), resultsPerQuery: 4, pricePer1000Usd: 2.5,
    budget: { dailyUsd: 5, totalUsd: 30 }, ai: null, now: NOW, sourceKey: SOURCE_KEY, log: () => {}, ...overrides,
  });
  const articles = () => db.electionNewsArticle.findMany({ where: mine, include: { labels: { orderBy: { id: 'asc' } } }, orderBy: { url: 'asc' } });
  const runRow = (id: string) => db.ingestionRun.findUniqueOrThrow({ where: { id } });
  /** Every run, whatever became of it, must leave details the page, the admin list and the caps can read. */
  const metadataOf = async (id: string) => RunMetadataSchema.parse((await runRow(id)).metadata);

  test('a normal run keeps the answer, then stores and labels each article once, and a rerun adds nothing', async () => {
    const search = fakeSearch([...rows(), row('old', 'Jane Example in an old story', { hours: 24 * 8 })]);
    const { store, files } = fakeStore();
    const stats = await sync(search.client, { store });
    assert.deepEqual([stats.status, stats.fetched, stats.usable, stats.newArticles, stats.days], ['SUCCEEDED', 4, 3, 3, 7]);

    const [request] = search.requests;
    assert.deepEqual([request.queries.length, request.maxItemsPerQuery, request.maxItems, request.days], [SEARCHES, 4, 40, 7]);
    assert(request.queries.every((query) => query.endsWith(' when:7d') && !query.includes('Pat Gone')));

    const [bakery, gone, run] = await articles();
    assert.deepEqual(run.queries, ['"Jane Example" (2028 OR presidential)'], 'the search as we sent it, without its window');
    assert.deepEqual([run.labels.length, run.labels[0].relation, run.labels[0].source, run.labels[0].parties], [1, 'ABOUT', 'CODE', ['D']]);
    assert.deepEqual(run.labels[0].people, [{ key: 'jane-example', name: 'Jane Example', party: 'D' }]);
    assert.deepEqual((gone.labels[0].people as Array<{ key: string }>).map(({ key }) => key), ['pat-gone'], 'not searched, still recognised');
    assert.equal(bakery.labels[0].relation, 'NOT_RELATED');

    const artifact = await db.rawArtifact.findUniqueOrThrow({ where: { id: run.rawArtifactId } });
    const kept = JSON.parse(gunzipSync(files.get(artifact.storageKey)!).toString());
    assert.equal(kept.items.length, 4, 'the row we did not use is kept too');
    assert.deepEqual([artifact.status, kept.searches], ['VALIDATED', request.queries]);

    const metadata = await metadataOf(stats.ingestionRunId);
    assert.deepEqual([metadata.costUsd, metadata.costEstimated, metadata.newArticles, metadata.rejected], [0.05, false, 3, { too_old: 1 }]);
    assert.deepEqual(metadata.labels, { ABOUT: 2, MAYBE: 0, NOT_RELATED: 1 });
    assert.equal(metadata.actorBuild, '1.2.345');
    assert.deepEqual(metadata.people.map(({ key }) => key), ['jane-example', 'john-sample'], 'only who was searched for');

    const again = await sync(fakeSearch(rows()).client, { now: later(1) });
    assert.deepEqual([again.status, again.usable, again.newArticles], ['SUCCEEDED', 3, 0]);
    assert((await articles()).every(({ labels, ingestionRunId }) => labels.length === 1 && ingestionRunId === stats.ingestionRunId));

    // The lease should prevent this, but two runs at once must still store and label an article once.
    const both = await Promise.all([1, 2].map(() => sync(fakeSearch([row('race', 'John Sample joins the 2028 presidential race')]).client, { now: later(2) })));
    assert.equal(both.reduce((total, { newArticles }) => total + newArticles, 0), 1);
    assert.deepEqual((await articles()).map(({ labels }) => labels.length), [1, 1, 1, 1]);
  });

  test('money: every search shrinks equally, then the run is skipped, and Apify is not called', async () => {
    // $0.0030 a result with the margin, so $0.08 buys 26 results: 2 for each of 10 searches.
    const budget = { dailyUsd: 0.08, totalUsd: 30 };
    const search = fakeSearch(rows(), 0.055);
    const small = await sync(search.client, { budget });
    assert.deepEqual([search.requests[0].maxItemsPerQuery, search.requests[0].maxItems], [2, 20]);
    assert(search.requests[0].maxChargeUsd <= 0.08);
    const metadata = await metadataOf(small.ingestionRunId);
    assert.deepEqual([metadata.perSearch, metadata.wantedPerSearch], [2, 4]);

    const blocked = fakeSearch(rows());
    const skipped = await sync(blocked.client, { budget, now: later(2) });
    assert.deepEqual([skipped.status, skipped.costUsd, blocked.requests.length], ['SKIPPED', 0, 0]);
    assert.match(skipped.reason!, /daily news budget has \$0\.0[23] left/);
    assert.equal((await runRow(skipped.ingestionRunId)).status, 'CANCELLED');
    assert.equal((await metadataOf(skipped.ingestionRunId)).costUsd, 0);

    const month = await sync(blocked.client, { budget: { dailyUsd: 5, totalUsd: 0.08 }, now: later(24 * 20) });
    assert.match(month.reason!, /30-day news budget/);
    const freed = fakeSearch(rows(later(24 * 31)));
    assert.equal((await sync(freed.client, { budget: { dailyUsd: 5, totalUsd: 0.08 }, now: later(24 * 31) })).status, 'SUCCEEDED', 'a month later the first run no longer counts');
  });

  test('money: the listed price counts when Apify reports less, or nothing', async () => {
    for (const [reported, hours] of [[0.001, 0], [null, 1]] as const) {
      const stats = await sync(fakeSearch(rows(), reported).client, { startUsd: 0.005, now: later(hours) });
      assert.equal(stats.costUsd, 0.0125);
      assert.equal((await metadataOf(stats.ingestionRunId)).costEstimated, true);
    }
  });

  test('a failed run counts its whole cap, an answer nobody can use says why, and older articles stay', async () => {
    await sync(fakeSearch(rows()).client);
    const failed = await sync(fakeSearch(new NewsSearchError('Apify run x ended FAILED', 'x')).client, { now: later(1) });
    assert.equal(failed.status, 'FAILED');
    const metadata = await metadataOf(failed.ingestionRunId);
    assert.deepEqual([metadata.costUsd, metadata.apifyRunId], [0.12, 'x'], '40 results at $2.50 per 1,000, plus the margin');
    // A dropped connection says nothing about whether the run went on.
    assert.equal((await sync(fakeSearch(new Error('socket hang up')).client, { now: later(2) })).costUsd, 0.12);
    const quoted = await sync(fakeSearch(new Error('GET https://api.apify.com/v2/x?token=made-up-1 failed')).client, { now: later(2) });
    assert.deepEqual([quoted.reason, (await runRow(quoted.ingestionRunId)).errorSummary], Array(2).fill('GET https://api.apify.com/v2/x?token=[redacted] failed'));
    // A wrong token is refused before anything starts, so fixing it must not have to wait a day for the budget.
    const refused = new ApifyApiError({ status: 401, data: { error: { type: 'user-or-token-not-found', message: 'User was not found' } }, config: { url: 'https://api.apify.com/v2/acts/x/runs', method: 'post' } } as never, 1);
    assert.equal((await sync(fakeSearch(refused).client, { now: later(2) })).costUsd, 0);

    const empty = await sync(fakeSearch([], 0.005).client, { now: later(3) });
    assert.deepEqual([empty.status, empty.reason, empty.costUsd], ['FAILED', 'Apify returned no results', 0.005]);
    const redirects = await sync(fakeSearch([{ title: 'A story', url: 'https://news.google.com/rss/articles/x', publishedAt: NOW.toISOString() }]).client, { now: later(4) });
    assert.equal(redirects.status, 'FAILED');
    assert.match(redirects.reason!, /None of Apify's 1 results could be used \(google_redirect 1\).*url=news\.google\.com/);
    assert.equal((await db.rawArtifact.findFirstOrThrow({ where: { ingestionRunId: redirects.ingestionRunId } })).status, 'REJECTED');
    assert.equal((await articles()).length, 3);
  });

  test('when the answer cannot be kept, nothing from it is used, and its cost still counts', async () => {
    const stats = await sync(fakeSearch(rows()).client, { store: { describe: 'broken', put: async () => { throw new Error('bucket is not reachable'); } } });
    assert.deepEqual([stats.status, stats.reason, stats.costUsd], ['FAILED', 'bucket is not reachable', 0.05]);
    assert.equal((await metadataOf(stats.ingestionRunId)).costUsd, 0.05);
    assert.equal((await articles()).length, 0);
  });

  test('missed days are searched again: failed runs do not count as a good one', async () => {
    await sync(fakeSearch(rows()).client);
    await sync(fakeSearch(new Error('down')).client, { now: later(24) });
    // 49 hours old: outside two days, inside the slack for a run that starts late.
    const search = fakeSearch([row('missed', 'Jane Example and the 2028 presidential primary', { hours: 49, now: later(49.5) })]);
    const stats = await sync(search.client, { now: later(49.5) });
    assert.deepEqual([search.requests[0].days, stats.newArticles], [2, 1]);
    assert(search.requests[0].queries.every((query) => query.endsWith(' when:2d')));
  });

  test('a search that ran out of time keeps what it found, and its days are searched again until a run is complete', async () => {
    const cut = await sync(fakeSearch(rows(), 0.05, 'TIMED-OUT').client);
    assert.deepEqual([cut.status, cut.newArticles, (await metadataOf(cut.ingestionRunId)).incomplete], ['SUCCEEDED', 3, true]);
    const daysAt = async (hours: number, status?: string) => {
      const search = fakeSearch(rows(later(hours)), 0.05, status);
      const { ingestionRunId } = await sync(search.client, { now: later(hours) });
      assert.equal((await metadataOf(ingestionRunId)).incomplete, status === 'TIMED-OUT');
      return search.requests[0].days;
    };
    assert.equal(await daysAt(24), 7, 'the first complete run');
    assert.equal(await daysAt(48, 'TIMED-OUT'), 1);
    assert.equal(await daysAt(72), 2);
    assert.equal(await daysAt(96), 1);
  });

  test('an article that comes back at another link is not new, so a hidden one stays hidden; a later one with its headline is', async () => {
    const live = (slug: string, hours: number, now = NOW) => row(slug, '2028 presidential race: live updates', { hours, now });
    await sync(fakeSearch([live('live?icid=home', 3)]).client);
    const [{ id }] = await articles();
    await db.electionNewsLabel.create({ data: { articleId: id, relation: 'ABOUT', topic: 'CAMPAIGN', isHidden: true, source: 'ADMIN', version: 'admin', createdBy: ADMIN } });
    const elsewhere = { ...live('live', 23, later(20)), publisherUrl: 'https://other-sync-test.example/live' };
    const again = await sync(fakeSearch([{ ...live('live', 23, later(20)), title: '2028 Presidential Race: Live Updates' }, elsewhere]).client, { now: later(20) });
    assert.deepEqual([again.status, again.usable, again.newArticles], ['SUCCEEDED', 2, 1], 'another outlet\'s is its own article');
    assert.equal((await sync(fakeSearch([live('live-day-2', 3, later(24))]).client, { now: later(24) })).newArticles, 1, 'a daily page is new each day');
    assert.deepEqual((await articles()).map(({ url }) => url.split('//')[1]), ['news-sync-test.example/live-day-2', 'news-sync-test.example/live?icid=home', 'other-sync-test.example/live']);
  });

  test('polls cannot be read: the last good run fills in the missing names, except people the list rules out', async () => {
    const drew = person('Drew Declined', 'R');
    await sync(fakeSearch(rows()).client, { field: async () => ({ people: [...FIELD, drew], pollsUnreadable: false }) });
    await db.presidentialCandidate.create({
      data: { cycle: 2028, key: drew.key, name: drew.name, party: 'R', status: 'DECLINED', sourceUrl: 'https://example.com/no', createdBy: ADMIN, updatedBy: ADMIN },
    });
    // Jane is on the list under a fuller name, so she is searched once. Only John is missing.
    const listed = [person('Jane Q. Example', 'D', 'declared')];
    const search = fakeSearch(rows(later(24)));
    const stats = await sync(search.client, { field: async () => ({ people: listed, pollsUnreadable: true }), now: later(24) });
    assert.deepEqual(search.requests[0].queries.slice(0, 2).map((query) => query.split('"')[1]), ['Jane Q. Example', 'John Sample']);
    assert.equal(search.requests[0].queries.length, SEARCHES);
    assert.equal((await metadataOf(stats.ingestionRunId)).peopleFromLastRun, true);

    // A list that is shorter because polls say so stays shorter.
    const read = await sync(fakeSearch(rows(later(48))).client, { field: async () => ({ people: listed, pollsUnreadable: false }), now: later(48) });
    const metadata = await metadataOf(read.ingestionRunId);
    assert.deepEqual([metadata.people.length, metadata.peopleFromLastRun], [1, false]);
  });

  test('AI labels are added on top of the code\'s, never over an admin\'s, and a failure leaves the run good', async () => {
    const ai = (client: LabelClient | null) => ({ client, model: 'claude-haiku-5-5', dailyBudgetUsd: 5 });
    const answers: LabelClient = {
      async label({ user }) {
        // An admin corrects the bakery article while the AI is still thinking.
        const bakery = (await articles()).find(({ url }) => url.endsWith('/bakery'))!;
        await db.electionNewsLabel.create({ data: { articleId: bakery.id, relation: 'NOT_RELATED', topic: 'OTHER', isHidden: true, source: 'ADMIN', version: 'admin', createdBy: ADMIN } });
        const ids = [...user.matchAll(/"id":"(a\d+)"/g)].map(([, id]) => id);
        return { output: { labels: ids.map((id) => ({ id, relation: 'MAYBE', topic: 'money', isOpinion: true })) }, model: 'claude-haiku-5-5', inputTokens: 10, outputTokens: 10 };
      },
    };
    const stats = await sync(fakeSearch(rows()).client, { ai: ai(answers) });
    assert.deepEqual([stats.status, stats.aiProblem], ['SUCCEEDED', null]);
    const [bakery, , run] = await articles();
    assert.deepEqual(bakery.labels.map(({ source }) => source), ['CODE', 'ADMIN']);
    assert.deepEqual(run.labels.map(({ source, relation }) => [source, relation]), [['CODE', 'ABOUT'], ['AI', 'MAYBE']]);
    assert.deepEqual([run.labels[1].people, run.labels[1].parties, run.labels[1].isOpinion], [run.labels[0].people, ['D'], true]);
    assert(run.labels[1].agentRunId);
    const metadata = await metadataOf(stats.ingestionRunId);
    assert.deepEqual([metadata.labelledBy, metadata.labels], ['AI', { ABOUT: 0, MAYBE: 2, NOT_RELATED: 1 }]);

    // Nothing new: the page still shows the AI's labels, so it must still say so.
    const quiet = await sync(fakeSearch(rows()).client, { ai: ai(answers), now: later(1) });
    assert.equal((await metadataOf(quiet.ingestionRunId)).labelledBy, 'AI');

    const broken: LabelClient = { label: async () => { throw new Error('overloaded'); } };
    for (const [client, slug, hours] of [[broken, 'a', 2], [null, 'b', 3]] as const) {
      const failed = await sync(fakeSearch([row(slug, `John Sample enters the 2028 presidential race, part ${slug}`)]).client, { ai: ai(client), now: later(hours) });
      assert.deepEqual([failed.status, failed.newArticles], ['SUCCEEDED', 1]);
      assert(failed.aiProblem);
      const after = await metadataOf(failed.ingestionRunId);
      assert.deepEqual([after.labelledBy, after.labels.ABOUT, after.aiProblem], ['CODE', 1, failed.aiProblem]);
    }
  });

  test('the AI alone cannot hide an article that says it is about the race, and dropping most of them is reported', async () => {
    const allUnrelated: LabelClient = {
      label: async ({ user }) => ({
        output: { labels: [...user.matchAll(/"id":"(a\d+)"/g)].map(([, id]) => ({ id, relation: 'NOT_RELATED', topic: 'other', isOpinion: false })) },
        model: 'claude-haiku-5-5', inputTokens: 10, outputTokens: 10,
      }),
    };
    const ai = { client: allUnrelated, model: 'claude-haiku-5-5', dailyBudgetUsd: 5 };
    const logs: string[] = [];
    const log = (line: string) => logs.push(line);
    const few = await sync(fakeSearch(rows()).client, { ai, log });
    assert.deepEqual(few.labels, { ABOUT: 0, MAYBE: 2, NOT_RELATED: 1 });
    assert(!logs.some((line) => line.includes('Check them')), 'too few to judge');

    const many = Array.from({ length: 10 }, (_, index) => row(`stop-${index}`, `Jane Example campaign stop number ${index} in the 2028 presidential race`, { now: later(1) }));
    const stats = await sync(fakeSearch(many).client, { ai, log, now: later(1) });
    assert.deepEqual(stats.labels, { ABOUT: 0, MAYBE: 10, NOT_RELATED: 0 });
    assert.equal(logs.filter((line) => line.includes('called 10 of 10 articles not related')).length, 1);
  });

  test('a run that died is marked as failed and its cap stays spent', async () => {
    // The process dies during the search: what the row says then is all the next run has.
    let during: Awaited<ReturnType<typeof runRow>> | undefined;
    const dies = fakeSearch(rows());
    const { ingestionRunId } = await sync({ ...dies.client, search: async (request) => {
      during = await db.ingestionRun.findFirstOrThrow({ where: { source: { key: SOURCE_KEY } } });
      return dies.client.search(request);
    } });
    await db.electionNewsArticle.deleteMany({ where: mine });
    await db.ingestionRun.update({ where: { id: ingestionRunId }, data: { status: during!.status, completedAt: null, metadata: during!.metadata! } });

    const budget = { dailyUsd: 0.16, totalUsd: 30 };
    const search = fakeSearch(rows());
    await sync(search.client, { budget, now: new Date(NOW.getTime() + NEWS_2028_LEASE_MS + 1000) });
    const dead = await runRow(ingestionRunId);
    assert.equal(dead.status, 'FAILED');
    assert.match(dead.errorSummary!, /stopped before it finished/);
    assert.equal(RunMetadataSchema.parse(dead.metadata).costUsd, 0.12);
    assert.equal(search.requests[0].maxItemsPerQuery, 1, 'only $0.04 was left');
  });

  test('a daily run waits out the seconds in which yesterday\'s run would still count', async () => {
    await sync(fakeSearch(rows()).client);
    const early = new Date(later(24).getTime() - 2000);
    const wait = await waitForDailyCap(db, SOURCE_KEY, early);
    assert.equal(wait, 2100);
    // $0.12 a full run: without the wait this one would find $0.05 of the $0.13 gone.
    const search = fakeSearch(rows(later(24)));
    await sync(search.client, { budget: { dailyUsd: 0.13, totalUsd: 30 }, now: new Date(early.getTime() + wait) });
    assert.equal(search.requests[0].maxItemsPerQuery, 4);
    assert.equal(await waitForDailyCap(db, SOURCE_KEY, later(12)), 0, 'a second run the same day is not held back');
  });
});
