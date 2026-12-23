import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
// The handler test checks the answer when the polls database is not configured.
delete process.env.POLLS_DATABASE_URL;

test('poll queries are validated and normalized', async () => {
  const { pollsQuery, averagesQuery } = await import('./polls.routes.js');
  assert.deepEqual(pollsQuery.parse({ race: 'pa-sen' }), { race: 'PA-SEN', limit: 25 });
  assert.deepEqual(pollsQuery.parse({ race: ' PA-07 ', limit: '10' }), { race: 'PA-07', limit: 10 });
  for (const race of [undefined, '', 'PA', 'PA-7', 'PA-GOV', 'PENN-SEN', ['PA-SEN']]) {
    const parsed = pollsQuery.safeParse({ race });
    assert.equal(parsed.success, false, String(race));
    assert.match(parsed.error!.issues[0].message, /race code such as PA-SEN/);
  }
  for (const limit of ['0', '101', '2.5', 'x']) assert.equal(pollsQuery.safeParse({ race: 'PA-SEN', limit }).success, false, limit);

  assert.deepEqual(averagesQuery.parse({ races: 'pa-sen, PA-07,PA-07,' }), { races: ['PA-SEN', 'PA-07'] });
  for (const races of [undefined, '', 'PA-SEN,nope', Array.from({ length: 61 }, (_, i) => `CA-${String(i).padStart(2, '0')}`).join(',')]) {
    assert.equal(averagesQuery.safeParse({ races }).success, false, String(races).slice(0, 20));
  }
});

test('a failed national read logs the host it asked, never the login or key in that address', async (t) => {
  const express = (await import('express')).default;
  const { env } = await import('../config/env.js');
  // Its own copy of the routes: they keep one VoteHub client, and the other tests need the real address.
  const ownCopy = './polls.routes.js?failed-read';
  const { default: router } = await import(ownCopy) as typeof import('./polls.routes.js');
  const realAddress = env.VOTEHUB_API_BASE_URL;
  env.VOTEHUB_API_BASE_URL = 'https://made-up-user:made-up-login@polls.example/v1?token=made-up-token';
  const app = express();
  app.use('/api/polls', router);
  const server = app.listen(0);
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', ((input: string, init?: RequestInit) => (String(input).startsWith('http://127.0.0.1') ? realFetch(input, init) : Promise.resolve(new Response('no', { status: 404 })))) as typeof fetch);
  const logged = t.mock.method(console, 'error', () => {});
  try {
    const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/polls/national`);
    assert.equal(answer.status, 503);
    assert.deepEqual(await answer.json(), { error: 'National polls are unavailable', code: 'UNAVAILABLE' });
    const lines = logged.mock.calls.map((call) => call.arguments.join(' '));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^National polls lookup failed: VoteHub API 404 for https:\/\/\[redacted\]@polls\.example/);
    assert.doesNotMatch(lines[0], /made-up/);
  } finally {
    env.VOTEHUB_API_BASE_URL = realAddress;
    server.close();
  }
});

test('national polls still answer from VoteHub without a polls database; the stored ones say why there is nothing', async () => {
  const express = (await import('express')).default;
  const { fakeVoteHubFetch, samplePolls } = await import('../services/polls/test-fixtures.js');
  const { default: router } = await import('./polls.routes.js');
  const app = express();
  app.use('/api/polls', router);
  const server = app.listen(0);
  const realFetch = globalThis.fetch;
  const types = ['approval', 'favorability', 'generic-ballot'];
  const votehub = fakeVoteHubFetch(Object.fromEntries(types.map((type) => [type, samplePolls(type)])));
  globalThis.fetch = ((input: string, init?: RequestInit) => (String(input).startsWith('http://127.0.0.1') ? realFetch(input, init) : votehub(input, init))) as typeof fetch;
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/polls`;
    const national = await fetch(`${base}/national`);
    assert.equal(national.status, 200);
    assert.match(national.headers.get('cache-control') ?? '', /s-maxage=300/);
    const { data } = await national.json() as { data: Record<string, unknown> };
    assert.deepEqual(Object.keys(data).sort(), ['approval', 'asOf', 'favorability', 'fetchedAt', 'genericBallot', 'method', 'source']);
    for (const path of ['/primaries', '/national/trends']) {
      const answer = await fetch(`${base}${path}`);
      assert.equal(answer.status, 503, path);
      assert.deepEqual(await answer.json(), { error: 'Polls are not connected yet', code: 'NOT_CONFIGURED' });
    }
  } finally {
    globalThis.fetch = realFetch;
    server.close();
  }
});

test('the polls API answers 400 for a bad race and 503 when the polls database is not configured', async () => {
  const express = (await import('express')).default;
  const { default: router } = await import('./polls.routes.js');
  const app = express();
  app.use('/api/polls', router);
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/polls`;
    const bad = await fetch(`${base}?race=nope`);
    assert.equal(bad.status, 400);
    const missing = await fetch(`${base}?race=PA-SEN`);
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), { error: 'Polls are not connected yet', code: 'NOT_CONFIGURED' });
    assert.equal((await fetch(`${base}/averages?races=PA-SEN`)).status, 503);
  } finally {
    server.close();
  }
});

test('admin poll review bodies are validated', async () => {
  const { acceptBody, rejectBody, reviewQuery } = await import('./admin-polls.routes.js');
  assert.deepEqual(acceptBody.parse({}), {});
  assert.deepEqual(acceptBody.parse({ raceCode: 'tx-15' }), { raceCode: 'TX-15' });
  assert.equal(acceptBody.safeParse({ raceCode: 'TX' }).success, false);
  assert.equal(acceptBody.safeParse({ raceCode: 'TX-15', status: 'PUBLISHED' }).success, false);
  assert.deepEqual(rejectBody.parse({ replaces: 'PUBLISHED' }), { replaces: 'PUBLISHED' });
  assert.equal(rejectBody.safeParse({ replaces: 'NEEDS_REVIEW' }).success, false);
  assert.deepEqual(reviewQuery.parse({}), { limit: 50 });
  assert.equal(reviewQuery.safeParse({ reason: 'whatever' }).success, false);
});
