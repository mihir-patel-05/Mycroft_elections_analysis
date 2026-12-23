import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { startStaffServer } from '../routes/staff-test-server.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
const USERNAME = 'test-admin-audit';
const TITLE = 'Test admin audit deadline';

describe('the record of admin changes', { skip: !testDatabaseUrl }, () => {
  let db: PrismaClient;
  let api: Awaited<ReturnType<typeof startStaffServer>>;
  let sessionId: string;
  const token = randomUUID();
  const send = (method: string, path: string, body?: unknown) => api.send(method, path, body, { from: '192.0.2.44', headers: { 'x-admin-key': token } });
  /** The rows, once there are `count`: each is written just after its answer is sent. */
  const rows = async (count: number) => {
    for (let i = 0; i < 100; i += 1) {
      const found = await db.adminAudit.findMany({ where: { username: USERNAME }, orderBy: { id: 'asc' } });
      if (found.length >= count) return found;
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    return db.adminAudit.findMany({ where: { username: USERNAME }, orderBy: { id: 'asc' } });
  };
  const clean = async () => {
    await db.adminAudit.deleteMany({ where: { username: USERNAME } });
    await db.adminUser.deleteMany({ where: { username: USERNAME } });
    await db.deadline.deleteMany({ where: { title: { startsWith: TITLE } } });
    await db.presidentialCandidate.deleteMany({ where: { createdBy: USERNAME } });
  };

  before(async () => {
    ({ prisma: db } = await import('../config/database.js'));
    const { default: adminRoutes } = await import('../routes/admin.routes.js');
    const { adminPresidentialFieldRouter } = await import('../routes/admin-presidential-field.routes.js');
    api = await startStaffServer({ '/api/admin/presidential-field': adminPresidentialFieldRouter, '/api/admin': adminRoutes });
  });
  beforeEach(async () => {
    await clean();
    const user = await db.adminUser.create({
      data: {
        username: USERNAME, passwordHash: 'unused',
        sessions: { create: { tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000) } },
      },
      include: { sessions: true },
    });
    sessionId = user.sessions[0].id;
  });
  after(async () => {
    await api.close();
    await clean();
    await db.$disconnect();
  });

  test('a change records who, from where, what was sent and what it replaced', async () => {
    const created = await send('POST', '/api/admin/deadlines', { title: TITLE, date: '2028-10-01', type: 'registration', states: ['PA'] });
    const { deadline } = (await created.json()) as { deadline: { id: string } };
    await rows(1);
    await send('PUT', `/api/admin/deadlines/${deadline.id}`, { title: `${TITLE} 2` });
    await rows(2);
    await send('DELETE', `/api/admin/deadlines/${deadline.id}`);
    const [create, update, remove] = await rows(3);

    assert.deepEqual(
      [create.method, create.path, create.status, create.before, create.address, create.sessionId],
      ['POST', '/api/admin/deadlines', 201, null, '192.0.2.44', sessionId],
    );
    assert.equal(JSON.parse(create.sent!).title, TITLE);
    assert.equal(JSON.parse(update.before!).title, TITLE);
    assert.deepEqual(JSON.parse(update.sent!), { title: `${TITLE} 2` });
    assert.equal(JSON.parse(remove.before!).title, `${TITLE} 2`);
    assert.equal(remove.status, 200);
    assert.ok(Math.abs(create.at.getTime() - Date.now()) < 60_000);
  });

  test('a deleted presidential candidate can be read back from the record', async () => {
    const candidate = await db.presidentialCandidate.create({
      data: { cycle: 2028, key: `test-${randomUUID()}`, name: 'Ann Alder', party: 'O', status: 'DECLARED', sourceUrl: 'https://example.com/', createdBy: USERNAME, updatedBy: USERNAME },
    });
    assert.equal((await send('DELETE', `/api/admin/presidential-field/${candidate.id}`)).status, 200);
    const [row] = await rows(1);
    assert.equal(JSON.parse(row.before!).name, 'Ann Alder');
  });

  test('a very long body is cut, even in the middle of a character, and still recorded', async () => {
    for (const pad of ['', 'x']) await send('POST', '/api/admin/deadlines', { title: `${pad}${'😀'.repeat(20_000)}` });
    for (const row of await rows(2)) assert.ok(row.sent!.length <= 20_000);
  });

  test('reading and signing out are not recorded, and a refused change is', async () => {
    assert.equal((await send('GET', '/api/admin/deadlines')).status, 200);
    assert.equal((await send('POST', '/api/admin/deadlines', { title: `${TITLE}\0` })).status, 400);
    assert.equal((await send('POST', '/api/admin/logout', {})).status, 200);
    const found = await rows(1);
    assert.deepEqual(found.map((row) => [row.method, row.path, row.status]), [['POST', '/api/admin/deadlines', 400]]);
  });
});
