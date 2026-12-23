import 'dotenv/config';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// The routes read through the shared client, so it must be the test database.
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;

// A cycle no real import uses, so the test never touches real rows.
const CYCLE = 2088;
const FIPS = '99901';
const EMAILS = ['zztest-research-1@example.test', 'zztest-research-2@example.test'];
let db: PrismaClient;
let server: Server;
let base: string;
let tokens: string[];

async function cleanUp() {
  await db.countyResult.deleteMany({ where: { cycle: CYCLE } });
  await db.county.deleteMany({ where: { fipsCode: FIPS } });
  await db.researcherUser.deleteMany({ where: { email: { in: EMAILS } } });
}

async function call(path: string, body?: unknown, token = tokens[0]) {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as any };
}

before(async () => {
  if (!testDatabaseUrl) return;
  const { default: express } = await import('express');
  const { default: router } = await import('./research.routes.js');
  const { env } = await import('../config/env.js');
  const { JWT_NAMES } = await import('../controllers/researcher-auth.controller.js');
  ({ prisma: db } = await import('../config/database.js'));
  await cleanUp();
  const users = await Promise.all(EMAILS.map((email) => db.researcherUser.create({ data: { email, passwordHash: 'unused' } })));
  tokens = users.map((user) => jwt.sign({ sub: user.id, email: user.email, tv: user.tokenVersion }, env.RESEARCHER_JWT_SECRET, { expiresIn: '5m', ...JWT_NAMES }));
  await db.county.create({ data: { fipsCode: FIPS, name: 'ZZ Test County', state: 'PA' } });
  const row = (state: string, officeType: string, district: string, party: string, votes: number) =>
    ({ countyFips: FIPS, cycle: CYCLE, state, officeType, district, party, candidateName: `${state} ${officeType} ${party}`, votes, votePct: 50 });
  await db.countyResult.createMany({
    data: [
      row('PA', 'HOUSE', '07', 'DEMOCRAT', 480), row('PA', 'HOUSE', '07', 'REPUBLICAN', 520),
      row('PA', 'SENATE', '', 'DEMOCRAT', 600), row('PA', 'SENATE', '', 'REPUBLICAN', 400),
      row('NJ', 'HOUSE', '03', 'DEMOCRAT', 550), row('NJ', 'HOUSE', '03', 'REPUBLICAN', 450),
    ],
  });
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(router);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (!testDatabaseUrl) return;
  await new Promise((resolve) => server.close(resolve));
  await cleanUp();
  await db.$disconnect();
});

test('simulations filter one stored baseline', { skip: !testDatabaseUrl }, async () => {
  const swings = { statewide: { D: 3, R: -3 } };
  const keys = async (filter: object) => {
    const { status, body } = await call('/simulate', { baselineCycle: CYCLE, swings, ...filter });
    assert.equal(status, 200);
    return body.races.map((race: { key: string }) => race.key).sort();
  };
  assert.deepEqual(await keys({}), ['NJ-HOUSE-03', 'PA-HOUSE-07', 'PA-SENATE-AT_LARGE']);
  assert.deepEqual(await keys({ state: 'PA' }), ['PA-HOUSE-07', 'PA-SENATE-AT_LARGE']);
  assert.deepEqual(await keys({ state: 'PA', officeType: 'HOUSE' }), ['PA-HOUSE-07']);
  assert.deepEqual((await call('/simulate', { baselineCycle: CYCLE, swings, state: 'PA', officeType: 'HOUSE' })).body.flippedSeats, { D: 1, R: 0 });
});

test('race lists and details answer as before', { skip: !testDatabaseUrl }, async () => {
  const { body } = await call(`/races?cycle=${CYCLE}&state=pa`);
  assert.deepEqual(body.races.map((race: { key: string; totalVotes: number }) => [race.key, race.totalVotes]), [[`PA-HOUSE-07-${CYCLE}`, 1000], [`PA-SENATE-AT_LARGE-${CYCLE}`, 1000]]);
  assert.equal((await call(`/races/PA/SENATE/AT_LARGE/${CYCLE}`)).body.rollup.demPct, 60);
  assert.equal((await call(`/counties/${FIPS}/history?officeType=senate&cycle=${CYCLE}`)).body.results.length, 2);
});

test('bad values are refused with a 400', { skip: !testDatabaseUrl }, async () => {
  for (const path of ['/races?cycle=abc', '/races?state[not]=PA', '/races/PA/HOUSE/07/abc', '/races/Penn/HOUSE/07/2022', '/counties/12/history', `/counties/${FIPS}/history?cycle=1`]) {
    assert.equal((await call(path)).status, 400, path);
  }
  const perRace = Object.fromEntries(Array.from({ length: 601 }, (_, index) => [`K${index}`, { D: 1, R: -1 }]));
  assert.equal((await call('/simulate', { baselineCycle: CYCLE, swings: { perRace } })).status, 400);
  assert.equal((await call('/simulate', { baselineCycle: 2023, swings: {} })).status, 400);
});

test('each researcher has their own limit', { skip: !testDatabaseUrl }, async () => {
  const statuses = [];
  for (let attempt = 0; attempt < 61; attempt++) statuses.push((await call(`/races?cycle=${CYCLE}`, undefined, tokens[1])).status);
  assert.deepEqual([statuses.filter((status) => status === 200).length, statuses.at(-1)], [60, 429]);
  assert.equal((await call(`/races?cycle=${CYCLE}`)).status, 200);
});

test('an address has a limit too, counted before the token is checked', { skip: !testDatabaseUrl }, async () => {
  const get = (from: string, headers: Record<string, string> = {}) =>
    fetch(`${base}/races?cycle=${CYCLE}`, { headers: { 'X-Forwarded-For': from, ...headers } });
  const signedIn = { Authorization: `Bearer ${tokens[0]}` };
  const statuses: number[] = [];
  for (let sent = 0; sent < 600; sent += 50) {
    statuses.push(...await Promise.all(Array.from({ length: 50 }, async () => {
      const response = await get('203.0.113.60');
      await response.arrayBuffer();
      return response.status;
    })));
  }
  assert.deepEqual([...new Set(statuses)], [401]);
  const refused = await get('203.0.113.60', signedIn);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('ratelimit-limit'), '600');
  assert.ok(Number(refused.headers.get('retry-after')) > 0);
  assert.match(((await refused.json()) as { error: string }).error, /wait a minute/);
  // Another address isn't affected, and an answer that got through shows the researcher's own limit.
  const other = await get('203.0.113.61', signedIn);
  assert.deepEqual([other.status, other.headers.get('ratelimit-limit')], [200, '60']);
});
