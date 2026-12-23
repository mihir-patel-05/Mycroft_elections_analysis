import 'dotenv/config';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { syncPolls } from '../services/polls/poll-sync.js';
import { fakeVoteHubFetch, subjectPoll } from '../services/polls/test-fixtures.js';
import { VoteHubClient } from '../services/polls/votehub-client.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_POLLS_DATABASE_URL');
process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
// The routes read the configured polls database; here that is the test one.
if (testDatabaseUrl) process.env.POLLS_DATABASE_URL = testDatabaseUrl;
const SOURCE = 'votehub-routes-test';

test('the national and primary routes answer from the polls database, with VoteHub never asked', { skip: !testDatabaseUrl }, async () => {
  const db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const express = (await import('express')).default;
  const { default: router } = await import('./polls.routes.js');
  const app = express();
  app.use('/api/polls', router);
  const server = app.listen(0);
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = ((input: string, init?: RequestInit) => {
    if (String(input).startsWith('http://127.0.0.1')) return realFetch(input, init);
    asked.push(String(input));
    return Promise.reject(new Error('VoteHub unreachable'));
  }) as typeof fetch;
  const clear = async () => {
    await db.poll.deleteMany({ where: { source: SOURCE } });
    await db.pollSyncRun.deleteMany({ where: { source: SOURCE } });
    await db.voteHubAverage.deleteMany({ where: { series: 'trump_approval', day: new Date('2000-01-01') } });
  };
  try {
    await clear();
    const polls = {
      approval: [subjectPoll('r1', 'approval', 'Donald Trump', { Approve: 38, Disapprove: 60 })],
      favorability: [subjectPoll('r2', 'favorability', 'JD Vance', { Favorable: 39, Unfavorable: 53 })],
      // Wyoming, so no real series shares it.
      'presidential-primary': [subjectPoll('r3', 'presidential-primary', '2028 Wyoming Republican', { 'Person A': 12, 'Person B': 30 })],
    };
    const client = new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: fakeVoteHubFetch(polls) });
    await syncPolls(db, client, [], { source: SOURCE, pollTypes: Object.keys(polls), now: new Date(), log: () => {} });
    // A day before any real one, so it is the first point whatever else is stored.
    await db.voteHubAverage.createMany({ data: ['approve', 'disapprove'].map((choice, index) => ({ series: 'trump_approval', day: new Date('2000-01-01'), choice, pct: 40 + index * 10, fetchedAt: new Date() })) });

    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/polls`;
    const get = async (path: string) => {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('cache-control') ?? '', /s-maxage=300/, path);
      return ((await response.json()) as { data: any }).data;
    };
    const national = await get('/national');
    assert.deepEqual(national.favorability.map((series: { subject: string }) => series.subject), ['Donald Trump', 'JD Vance']);
    assert.ok(national.approval.recent.length > 0);

    const primaries = await get('/primaries');
    const wyoming = primaries.series.find((series: { state: string | null }) => series.state === 'WY');
    assert.deepEqual([wyoming.party, wyoming.total, wyoming.polls[0].answers], ['R', 1, [{ choice: 'Person B', pct: 30 }, { choice: 'Person A', pct: 12 }]]);
    assert.ok(primaries.syncedAt);

    const trends = await get('/national/trends');
    assert.equal(trends.calculatedBy, 'VoteHub');
    assert.deepEqual(trends.series[0].points[0], ['2000-01-01', 40, 50]);
    assert.deepEqual(asked, []);
  } finally {
    globalThis.fetch = realFetch;
    await clear();
    server.close();
    await db.$disconnect();
  }
});

test('a failed read of the polls database logs what went wrong, without a login in the error', { skip: !testDatabaseUrl }, async (t) => {
  const express = (await import('express')).default;
  const { getPollsDb } = await import('../config/polls-database.js');
  const { default: router } = await import('./polls.routes.js');
  const db = getPollsDb()!;
  const failing = async () => { throw new Error('connection refused: postgresql://made-up-user:made-up-login@polls.example:5432/polls'); };
  const averages = db.voteHubAverage;
  Object.assign(db, { voteHubAverage: { findMany: failing, aggregate: failing } });
  const logged = t.mock.method(console, 'error', () => {});
  const app = express();
  app.use('/api/polls', router);
  const server = app.listen(0);
  try {
    const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/polls/national/trends`);
    assert.equal(answer.status, 503);
    assert.deepEqual(await answer.json(), { error: 'Polls are unavailable', code: 'UNAVAILABLE' });
    assert.deepEqual(logged.mock.calls.map((call) => call.arguments.join(' ')), ['Polls lookup failed: connection refused: postgresql://[redacted]@polls.example:5432/polls']);
  } finally {
    Object.assign(db, { voteHubAverage: averages });
    server.close();
  }
});
