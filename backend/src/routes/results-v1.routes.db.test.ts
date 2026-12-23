import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, mock, test } from 'node:test';
import express from 'express';
import { testDatabase } from '../utils/test-database.js';

/** The results routes over HTTP on the test database, which holds the day-0 fixture. Read-only. */
const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const skip = !testDatabaseUrl;
process.env.DATABASE_URL = testDatabaseUrl || 'postgresql://unused:unused@localhost:5432/unused';
process.env.FEATURE_ELECTION_DASHBOARD = 'true';
process.env.RESULTS_READ_SOURCE = 'database';
process.env.RESULTS_PROVIDER_MOCK_ENABLED = 'true';

let base: string;
let server: ReturnType<ReturnType<typeof express>['listen']>;
let prisma: typeof import('../config/database.js').prisma;
let clear: () => void;

before(async () => {
  ({ prisma } = await import('../config/database.js'));
  const routes = await import('./results-v1.routes.js');
  clear = routes.clearResultsCache;
  const app = express();
  app.use('/api/v1', routes.default);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(async () => {
  server?.close();
  await prisma.$disconnect();
});

/** Counts calls of one contest query. `mock.method` can't see the client's methods, which are made on demand. */
function countReads(name: 'findMany' | 'findFirst') {
  const contest = prisma.contest as unknown as Record<string, (...args: unknown[]) => unknown>;
  const real = contest[name];
  const counted = { count: 0, stop: () => { contest[name] = real; } };
  contest[name] = (...args) => { counted.count++; return real.apply(contest, args); };
  return counted;
}

test('one bootstrap read and one pass of JSON serve every visitor for 10 seconds', { skip }, async () => {
  clear();
  const reads = countReads('findMany');
  const first = await fetch(`${base}/bootstrap?units=none`);
  const text = await first.text();
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-type')!, /^application\/json/);
  const body = JSON.parse(text);
  assert.equal(body.meta.isMockData, true);
  assert(body.data.results.length > 0);
  const stable = JSON.stringify(body, (key, value) => (key === 'generatedAt' ? undefined : value));
  const etag = first.headers.get('etag')!;
  assert.equal(etag, `"${createHash('sha256').update(stable).digest('hex')}"`, 'the ETag is the one browsers already hold');

  const stringify = mock.method(JSON, 'stringify');
  try {
    assert.equal(await (await fetch(`${base}/bootstrap?units=none`)).text(), text, 'generatedAt included, so it is the same answer');
    assert.equal((await fetch(`${base}/bootstrap?units=none`, { headers: { 'If-None-Match': etag } })).status, 304);
    assert.equal(stringify.mock.callCount(), 0, 'a kept answer is not turned into JSON again');
  } finally {
    stringify.mock.restore();
  }
  assert.equal(reads.count, 1);
  reads.stop();
});

test('a race is read by its id, and a made-up id is a 404 that reads nothing', { skip }, async () => {
  clear();
  const { data } = await (await fetch(`${base}/bootstrap?units=none`)).json() as { data: { results: Array<{ data: { contest: { id: string } } | null }> } };
  const id = data.results.find((result) => result.data)!.data!.contest.id;
  const race = await fetch(`${base}/contests/${id}/results/current`);
  assert.equal(race.status, 200);
  assert.equal((await race.json() as { data: { contest: { id: string } } }).data.contest.id, id);

  const reads = [countReads('findFirst'), countReads('findMany')];
  for (const made of [randomUUID(), randomUUID(), 'x', '%20', 'constructor']) {
    const response = await fetch(`${base}/contests/${made}/results/current`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Contest not found' });
  }
  assert.equal((await fetch(`${base}/bootstrap?units=none`)).status, 200);
  assert.deepEqual(reads.map((read) => read.count), [0, 0], 'and the shared bootstrap is still kept');
  for (const read of reads) read.stop();
});
