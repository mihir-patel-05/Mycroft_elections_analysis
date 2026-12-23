import 'dotenv/config';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// The routes read through the shared client, so it must be the test database.
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;

// A cycle no real sync uses, so the test never touches real rows.
const CYCLE = 2090;
const FEC_ID = 'H0ZZ90001';
const COMMITTEE = 'CZY0001';
let db: PrismaClient;
let server: Server;
let base: string;
let id: string;

async function cleanUp() {
  await db.receipt.deleteMany({ where: { committeeId: COMMITTEE } });
  await db.disbursement.deleteMany({ where: { committeeId: COMMITTEE } });
  await db.committee.deleteMany({ where: { committeeId: COMMITTEE } });
  await db.candidate.deleteMany({ where: { candidateId: FEC_ID } });
}

const get = async (path: string) => {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, body: await response.json() as any };
};

before(async () => {
  if (!testDatabaseUrl) return;
  const { default: express } = await import('express');
  const { default: router } = await import('./candidates.routes.js');
  const { default: elections } = await import('./elections.routes.js');
  ({ prisma: db } = await import('../config/database.js'));
  await cleanUp();
  ({ id } = await db.candidate.create({ data: { candidateId: FEC_ID, name: 'ZZTEST, PAT 50%', office: 'H', state: 'PA', party: 'DEM', cycles: [CYCLE], electionYears: [CYCLE] } }));
  await db.committee.create({ data: { committeeId: COMMITTEE, name: 'ZZTEST FOR CONGRESS', candidateId: FEC_ID } });
  const receipt = (contributorName: string, contributorEmployer: string | null, contributionReceiptAmount: number, memoedSubtotal = false) =>
    ({ committeeId: COMMITTEE, cycle: CYCLE, contributorName, contributorEmployer, contributionReceiptAmount, memoedSubtotal });
  await db.receipt.createMany({
    data: [
      receipt('DOE, JANE', 'EXXONMOBIL', 100),
      receipt('DOE, JANE', 'EXXONMOBIL', 50),
      receipt('Doe, Jane ', 'ExxonMobil Corp', 25),
      receipt('ROE, RICHARD', 'EXXONMOBIL', 40),
      receipt('POE, PETER', 'A SMALL BAKERY', 285),
      receipt('DOE, JANE', 'EXXONMOBIL', 999, true),
    ],
  });
  const spent = (disbursementDescription: string | null, disbursementAmount: number) => ({ committeeId: COMMITTEE, cycle: CYCLE, disbursementDescription, disbursementAmount });
  await db.disbursement.createMany({
    data: [spent('TV ADVERTISING', 300), spent('TV ADVERTISING', 200), spent('Digital ads', 100), spent('PAYROLL', 250), spent('', 100), spent(null, 50)],
  });

  const app = express();
  app.use(express.json());
  app.use('/api/candidates', router);
  app.use('/api/elections', elections);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  if (!testDatabaseUrl) return;
  await new Promise((resolve) => server.close(resolve));
  await cleanUp();
  await db.$disconnect();
});

test('the finance and lobby breakdowns add up every itemized row, and are kept between requests', { skip: !testDatabaseUrl }, async () => {
  const finances = await get(`/candidates/${id}/finances/detailed?cycle=${CYCLE}`);
  assert.equal(finances.status, 200);
  assert.deepEqual(finances.body.spendingCategories, [
    { category: 'Media/Advertising', amount: 600, percentage: 60 },
    { category: 'Payroll', amount: 250, percentage: 25 },
    { category: 'Other', amount: 150, percentage: 15 },
  ]);

  const lobbies = await get(`/candidates/${id}/lobby-breakdown?cycle=${CYCLE}`);
  assert.equal(lobbies.body.totalReceipts, 500);
  assert.equal(lobbies.body.totalLobbyAmount, 215);
  const [oil] = lobbies.body.lobbies;
  assert.deepEqual([oil.totalAmount, oil.contributionCount, oil.percentageOfReceipts], [215, 4, 43]);
  assert.deepEqual(
    oil.topContributors.map((donor: { name: string; amount: number; count: number }) => [donor.name.trim().toUpperCase(), donor.amount, donor.count]),
    [['DOE, JANE', 175, 3], ['ROE, RICHARD', 40, 1]],
  );

  await db.receipt.create({ data: { committeeId: COMMITTEE, cycle: CYCLE, contributorName: 'LATE, LEE', contributorEmployer: 'EXXONMOBIL', contributionReceiptAmount: 1 } });
  assert.equal((await get(`/candidates/${id}/lobby-breakdown?cycle=${CYCLE}`)).body.totalLobbyAmount, 215, 'the second request is answered from memory');
  assert.equal((await get('/candidates/no-such-id/lobby-breakdown')).status, 404);
  assert.equal((await get('/candidates/no-such-id/finances/detailed')).status, 404);
});

test('a filter the API does not offer is refused, never passed to the database', { skip: !testDatabaseUrl }, async () => {
  const found = await get(`/candidates?cycle=${CYCLE}&state=pa&office=HOUSE&party=DEM`);
  assert.deepEqual([found.status, found.body.data.map((row: { id: string }) => row.id)], [200, [id]]);
  assert.equal((await get(`/elections?cycle=${CYCLE}&state=pa`)).status, 200);
  assert.equal((await get(`/elections/states/pa?cycle=${CYCLE}`)).body.state, 'PA');
  for (const path of [
    '/candidates?state[not]=PA', '/candidates?party[contains]=D', '/candidates?party[nonsense]=D', '/candidates?cycle=abc', '/candidates?page=99999999999999999999',
    `/candidates/${id}/finances?cycle=abc`, `/candidates/${id}/finances/detailed?cycle=0`, `/candidates/${id}/lobby-breakdown?cycle=99999999`,
    '/elections?cycle=abc', '/elections?district[not]=07', '/elections?state[not]=PA', '/elections/states/counts?cycle=abc', '/elections/states/PA?cycle=abc', '/elections/states/P1',
  ]) {
    const { status, body } = await get(path);
    assert.equal(status, 400, path);
    assert.equal(typeof body.error, 'string', path);
  }
});

test('search takes % and _ as the characters they are', { skip: !testDatabaseUrl }, async () => {
  const count = async (search: string) => (await get(`/candidates?cycle=${CYCLE}&search=${encodeURIComponent(search)}`)).body.data.length;
  assert.equal(await count('zztest'), 1);
  assert.equal(await count('PAT 50%'), 1);
  for (const search of ['%', 'PAT%50', 'ZZTES_', '\\', '5\\0']) assert.equal(await count(search), search === '%' ? 1 : 0, search);
});

test('the itemized rows are for admins only', { skip: !testDatabaseUrl }, async () => {
  for (const kind of ['receipts', 'disbursements']) {
    const { status, body } = await get(`/candidates/${id}/${kind}?cycle=${CYCLE}`);
    assert.equal(status, 401, kind);
    assert.equal(body.data, undefined, kind);
  }
});
