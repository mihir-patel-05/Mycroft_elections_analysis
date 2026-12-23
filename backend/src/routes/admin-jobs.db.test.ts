import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { startStaffServer } from './staff-test-server.js';
import { holdTestLock, testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
const USERNAME = 'test-admin-jobs';
const ROUTES = ['/api/admin/generate-elections', '/api/elections/generate'];

describe('the jobs an admin can start', { skip: !testDatabaseUrl }, () => {
  let db: PrismaClient;
  let env: { FEC_API_KEY?: string };
  let electionService: { generateElections: (cycle?: number) => Promise<unknown> };
  let locks: typeof import('../services/sync-lock.service.js');
  let api: Awaited<ReturnType<typeof startStaffServer>>;
  let unlock = async () => {};
  const token = randomUUID();
  const post = (path: string) => api.send('POST', path, {}, { headers: { 'x-admin-key': token } });
  const clean = async () => {
    await db.adminUser.deleteMany({ where: { username: USERNAME } });
    await db.adminAudit.deleteMany({ where: { username: USERNAME } });
    await db.syncLog.deleteMany({ where: { metadata: { path: ['test'], equals: USERNAME } } });
  };

  before(async () => {
    ({ prisma: db } = await import('../config/database.js'));
    ({ env } = await import('../config/env.js'));
    ({ electionService } = await import('../services/election.service.js'));
    locks = await import('../services/sync-lock.service.js');
    const [{ default: admin }, { default: elections }] = await Promise.all([import('./admin.routes.js'), import('./elections.routes.js')]);
    api = await startStaffServer({ '/api/admin': admin, '/api/elections': elections });
    unlock = await holdTestLock(testDatabaseUrl!, 'fec-full');
    await clean();
    await db.adminUser.create({
      data: { username: USERNAME, passwordHash: 'unused', sessions: { create: { tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000) } } },
    });
  });
  after(async () => {
    await api.close();
    await clean();
    await unlock();
    await db.$disconnect();
  });

  test('elections are generated only for a cycle Whitehall covers', async (t) => {
    const generate = t.mock.method(electionService, 'generateElections', async () => ({ electionsCreated: 0 }));
    for (const route of ROUTES) {
      for (const cycle of ['abc', '1999', '2027', '', '2028.5']) assert.equal((await post(`${route}?cycle=${cycle}`)).status, 400, `${route} ${cycle}`);
      assert.equal(generate.mock.callCount(), 0);
      assert.equal((await post(route)).status, 200);
      assert.equal((await post(`${route}?cycle=2028`)).status, 200);
      assert.deepEqual(generate.mock.calls.map((call) => call.arguments[0]), [2026, 2028]);
      generate.mock.resetCalls();
    }
  });

  test('generation waits for a sync or another run, and gives the lease back even when it fails', async (t) => {
    t.mock.method(console, 'error', () => {});
    const generate = t.mock.method(electionService, 'generateElections', async () => { throw new Error('Invalid `prisma.election.findMany()` invocation'); });
    const lease = await locks.acquireSyncLease('fec-full');
    assert.ok(lease);
    for (const route of ROUTES) assert.equal((await post(route)).status, 409);
    assert.equal(generate.mock.callCount(), 0);
    await locks.releaseSyncLease('fec-full', lease);
    for (const route of ROUTES) {
      const failed = await post(route);
      assert.equal(failed.status, 500);
      assert.doesNotMatch(await failed.text(), /prisma/);
    }
    assert.equal(await db.syncLease.count({ where: { name: 'fec-full' } }), 0);
  });

  test('the full sync is refused without an FEC key, while one runs, and within an hour of the last one', async () => {
    const key = env.FEC_API_KEY;
    try {
      delete env.FEC_API_KEY;
      assert.equal((await post('/api/admin/sync')).status, 503);
      env.FEC_API_KEY = 'made-up';
      const lease = await locks.acquireSyncLease('fec-full');
      assert.equal((await post('/api/admin/sync')).status, 409);
      await db.syncLog.create({ data: { syncType: 'full', status: 'completed', completedAt: new Date(), metadata: { test: USERNAME } } });
      const recent = await post('/api/admin/sync');
      assert.equal(recent.status, 409);
      assert.match(await recent.text(), /less than an hour ago/);
      await locks.releaseSyncLease('fec-full', lease!);
    } finally {
      env.FEC_API_KEY = key;
    }
  });
});
