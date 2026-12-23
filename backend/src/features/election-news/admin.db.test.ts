import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Prisma, PrismaClient } from '@prisma/client';
import type { Express } from 'express';
import { adminListQuery, type AdminArticle, type NewsPerson } from './contracts.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// The routes and the settings are read when they are first imported, below.
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
process.env.NEWS_2028_ENABLED = 'false';
process.env.APIFY_TOKEN = 'made-up-token-for-this-test';

const SOURCE = 'election-news-admin-test';
const ADMIN = 'election-news-test-admin';
const TOKEN = 'election-news-test-session';
const ID = 'election-news-admin-test-';
const NOW = new Date('2027-03-10T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

const jane: NewsPerson = { key: 'jane-example', name: 'Jane Example', party: 'D' };
const john: NewsPerson = { key: 'john-sample', name: 'John Sample', party: 'R' };
const gone: NewsPerson = { key: 'pat-former', name: 'Pat Former', party: 'O' };

describe('the admin side of the 2028 news, with a database', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  let admin: typeof import('./admin.js');
  let server: ReturnType<Express['listen']>;
  let base: string;
  let sourceId: string;

  const clean = async () => {
    await db.electionNewsArticle.deleteMany({ where: { id: { startsWith: ID } } });
    await db.rawArtifact.deleteMany({ where: { source: { key: SOURCE } } });
    await db.ingestionRun.deleteMany({ where: { source: { key: SOURCE } } });
    await db.dataSource.deleteMany({ where: { key: SOURCE } });
    await db.presidentialCandidate.deleteMany({ where: { createdBy: ADMIN } });
  };
  const addRun = (data: Partial<Prisma.IngestionRunUncheckedCreateInput>) =>
    db.ingestionRun.create({ data: { sourceId, parserVersion: 'test', status: 'SUCCEEDED', startedAt: NOW, completedAt: NOW, createdAt: NOW, ...data } });
  /** An article whose first label is the code's: about the race, with nobody named. */
  const addArticle = async (name: string, label: Partial<Prisma.ElectionNewsLabelUncheckedCreateInput> = {}, article: { headline?: string; outlet?: string; hours?: number } = {}) => {
    const run = await db.ingestionRun.findFirstOrThrow({ where: { sourceId } });
    const file = await db.rawArtifact.upsert({
      where: { sourceId_contentSha256: { sourceId, contentSha256: 'admin-test' } }, update: {},
      create: { sourceId, ingestionRunId: run.id, storageKey: 'admin-test', contentSha256: 'admin-test' },
    });
    await db.electionNewsArticle.create({
      data: {
        id: ID + name, cycle: 2028, headline: article.headline ?? 'Democratic hopefuls look at 2028', outlet: article.outlet ?? 'Example Times', outletDomain: 'example.com',
        url: `https://example.com/${name}`, publishedAt: hoursAgo(article.hours ?? 1), queries: ['2028 presidential election'], ingestionRunId: run.id, rawArtifactId: file.id,
        labels: { create: { relation: 'ABOUT', topic: 'CAMPAIGN', parties: ['D'], source: 'CODE', version: 'test', ...label } },
      },
    });
    return ID + name;
  };
  const relabel = (id: string, input: Parameters<typeof admin.relabelArticle>[2], by = ADMIN) => admin.relabelArticle(db, id, input, by, SOURCE);
  const list = async (query: Record<string, string> = {}) => {
    const answer = await admin.listArticles(db, adminListQuery.parse(query), NOW, SOURCE);
    return { ...answer, ids: answer.articles.map(({ id }) => id.slice(ID.length)) };
  };
  const call = async (method: string, path: string, body?: unknown, token: string | null = TOKEN) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { 'x-admin-key': token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as AdminArticle & { error: string } };
  };

  before(async () => {
    admin = await import('./admin.js');
    const { default: express } = await import('express');
    const { adminElectionNewsRouter } = await import('../../routes/admin-election-news.routes.js');
    await db.adminUser.deleteMany({ where: { username: ADMIN } });
    await db.adminUser.create({
      data: { username: ADMIN, passwordHash: 'unused', sessions: { create: { tokenHash: createHash('sha256').update(TOKEN).digest('hex'), expiresAt: new Date(Date.now() + 3_600_000) } } },
    });
    const app = express();
    app.use(express.json());
    app.use('/news', adminElectionNewsRouter);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/news`;
  });
  beforeEach(async () => {
    await clean();
    sourceId = (await db.dataSource.create({ data: { key: SOURCE, name: 'Test', type: 'OTHER', attributionText: 'Test' } })).id;
    await addRun({ metadata: { people: [jane, john] } as unknown as Prisma.InputJsonValue });
  });
  after(async () => {
    server?.close();
    await clean();
    await db.adminUser.deleteMany({ where: { username: ADMIN } });
    await db.$disconnect();
    await (await import('../../config/database.js')).prisma.$disconnect();
  });

  test('the list goes by the newest label, and finds words in the headline and outlet', async () => {
    await addArticle('about');
    await addArticle('maybe', { relation: 'MAYBE' }, { hours: 2, headline: 'Senate votes 50% of the time', outlet: 'Sample Post' });
    await addArticle('unrelated', { relation: 'NOT_RELATED' }, { hours: 3 });
    await addArticle('old', {}, { hours: 24 * 8 });
    await relabel(await addArticle('hidden', {}, { hours: 4 }), { hidden: true });
    // Was not related until an admin said it was.
    await relabel(await addArticle('fixed', { relation: 'NOT_RELATED' }, { hours: 5 }), { relation: 'ABOUT' });

    assert.deepEqual((await list()).ids, ['about', 'maybe', 'fixed']);
    assert.deepEqual((await list({ show: 'about', days: '30' })).ids, ['about', 'fixed', 'old']);
    assert.deepEqual((await list({ show: 'maybe' })).ids, ['maybe']);
    assert.deepEqual((await list({ show: 'not_related' })).ids, ['unrelated']);
    assert.deepEqual((await list({ show: 'hidden' })).ids, ['hidden']);
    assert.equal((await list({ show: 'all' })).total, 5);
    assert.deepEqual((await list({ q: 'POST senate' })).ids, ['maybe']);
    assert.deepEqual((await list({ q: '0%' })).ids, ['maybe'], '% is a character, not a wildcard');
    const past = await list({ page: '2' });
    assert.deepEqual([past.ids, past.total], [[], 3]);
  });

  test('a change is added as a new label that copies the rest, and the old one stays', async () => {
    const id = await addArticle('one', { people: [{ ...jane }], isOpinion: true, source: 'AI' });
    const { status, body } = await call('POST', `/${id}/labels`, { topic: 'polls' });
    assert.equal(status, 200, body.error);
    assert.deepEqual({ ...body.label, setAt: null }, {
      relation: 'ABOUT', topic: 'polls', isOpinion: true, people: [jane], parties: ['D'], hidden: false, source: 'ADMIN', setBy: ADMIN, setAt: null,
    });
    const rows = await db.electionNewsLabel.findMany({ where: { articleId: id }, orderBy: { id: 'asc' } });
    assert.deepEqual(rows.map(({ topic, source, version }) => [topic, source, version]), [['CAMPAIGN', 'AI', 'test'], ['POLLS', 'ADMIN', 'admin']]);
  });

  test('the parties follow the people, and the words when nobody is left', async () => {
    const id = await addArticle('one');
    assert.deepEqual((await relabel(id, { people: [john.key] })).label.parties, ['R']);
    const both = await relabel(id, { people: [john.key, jane.key, john.key] });
    assert.deepEqual([both.label.people, both.label.parties], [[jane, john], ['D', 'R']]);
    assert.deepEqual((await relabel(id, { people: [] })).label.parties, ['D']);
  });

  test('only people on the list, in the last good search, or already on the article can be named', async () => {
    await db.presidentialCandidate.create({
      data: { cycle: 2028, key: 'ann-listed', name: 'Ann Listed', party: 'O', status: 'DECLARED', sourceUrl: 'https://example.com', createdBy: ADMIN, updatedBy: ADMIN },
    });
    await addRun({ status: 'FAILED', completedAt: new Date(NOW.getTime() + 1000), metadata: { costUsd: 0 } });
    const id = await addArticle('one', { people: [{ ...gone }] });
    assert.deepEqual((await relabel(id, { people: ['ann-listed'] })).label.parties, ['O']);
    // Off every list, but on an earlier label, so a mistake can be put right.
    assert.deepEqual((await relabel(id, { people: [gone.key, jane.key] })).label.people, [jane, gone]);
    await assert.rejects(relabel(id, { people: ['no-one'] }), /"no-one" is not on the list/);
    const { people } = await list();
    assert.deepEqual(people.filter(({ key }) => ['ann-listed', jane.key, john.key, gone.key].includes(key)).map(({ key }) => key), [jane.key, 'ann-listed', john.key]);
  });

  test('two admins changing one article at once keep both changes', async () => {
    const id = await addArticle('one');
    await Promise.all([relabel(id, { hidden: true }, 'first'), relabel(id, { topic: 'money' }, 'second'), relabel(id, { relation: 'MAYBE' }, 'third')]);
    const [{ label }] = (await list({ show: 'hidden' })).articles;
    assert.deepEqual([label.hidden, label.topic, label.relation], [true, 'money', 'MAYBE']);
  });

  test('requests that cannot be done say why, with the news switched off', async () => {
    const id = await addArticle('one');
    assert.equal((await call('GET', '/', undefined, null)).status, 401);
    assert.equal((await call('POST', `/${id}/labels`, { hidden: true }, null)).status, 401);
    assert.equal((await call('GET', '/')).status, 200);
    assert.equal((await call('GET', '/status')).status, 200);
    for (const body of [{}, { hidden: false }, { people: [] }, { relation: 'NO' }, { people: ['no-one'] }]) {
      const answer = await call('POST', `/${id}/labels`, body);
      assert.equal(answer.status, 400, JSON.stringify(body));
      assert.ok(answer.body.error);
    }
    assert.equal((await call('POST', `/${ID}missing/labels`, { hidden: true })).status, 404);
    assert.equal(await db.electionNewsLabel.count({ where: { articleId: id } }), 1, 'a refused change adds nothing');
  });

  test('a wrong setting is named without its value, which may be a secret pasted in the wrong place', async () => {
    const { env } = await import('../../config/env.js');
    const { electionNewsProblem } = await import('./run.js');
    const { APIFY_NEWS_ACTOR_ID, NEWS_2028_SYNC_CRON } = env;
    Object.assign(env, { APIFY_NEWS_ACTOR_ID: 'example/actor', NEWS_2028_SYNC_CRON: 'pasted-by-mistake' });
    try {
      assert.equal(electionNewsProblem(), 'NEWS_2028_SYNC_CRON is not a valid cron expression');
    } finally {
      Object.assign(env, { APIFY_NEWS_ACTOR_ID, NEWS_2028_SYNC_CRON });
    }
  });

  test('the status adds up the spend, survives runs without details, and shows no token', async () => {
    await addRun({ createdAt: hoursAgo(2), recordsFetched: 90, metadata: { costUsd: 0.5, newArticles: 12, perSearch: 8, aiProblem: 'over budget' } });
    await addRun({ createdAt: hoursAgo(24 * 10), metadata: { costUsd: 0.25 } });
    await addRun({ createdAt: hoursAgo(24 * 40), metadata: { costUsd: 4 } });
    await addRun({
      createdAt: hoursAgo(1), status: 'FAILED',
      errorSummary: 'GET https://api.example.com/?token=abc123&x=1 with made-up-token-for-this-test and apify_api_Zz9 failed',
    });
    const status = await admin.newsStatus(db, NOW, SOURCE);
    assert.equal(status.enabled, false);
    assert.deepEqual([status.spend.last24hUsd, status.spend.last30dUsd], [0.5, 0.75]);
    const [, failed, good] = status.runs;
    assert.equal(failed.reason, 'GET https://api.example.com/?token=[redacted]&x=1 with [redacted] and [redacted] failed');
    assert.deepEqual([failed.costUsd, failed.newArticles], [null, null], 'not known is not zero');
    assert.deepEqual([good.found, good.newArticles, good.perSearch, good.costUsd], [90, 12, 8, 0.5]);
    assert.match(good.reason!, /over budget/);

    const never = await admin.newsStatus(db, NOW, `${SOURCE}-never`);
    assert.deepEqual([never.runs, never.spend.last30dUsd], [[], 0]);
  });
});
