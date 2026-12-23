import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { hashPassword } from '../services/passwords.js';
import { saveAdmin } from '../services/staff-accounts.js';
import { startStaffServer } from './staff-test-server.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
const PASSWORD = 'a fictional admin password';
const PREFIX = 'test-admin-auth-';

describe('admin sign-in and sessions', { skip: !testDatabaseUrl }, () => {
  let db: PrismaClient;
  let api: Awaited<ReturnType<typeof startStaffServer>>;
  let username: string;
  const verify = (password: string, from?: string, name = username) => api.send('POST', '/api/admin/verify', { username: name, password }, { from });
  const clean = () => db.adminUser.deleteMany({ where: { username: { startsWith: PREFIX } } });

  before(async () => {
    ({ prisma: db } = await import('../config/database.js'));
    const { default: adminRoutes } = await import('./admin.routes.js');
    api = await startStaffServer({ '/api/admin': adminRoutes });
  });
  beforeEach(async () => {
    await clean();
    username = `${PREFIX}${randomUUID()}`;
    await db.adminUser.create({ data: { username, passwordHash: await hashPassword(PASSWORD) } });
  });
  after(async () => {
    await api.close();
    await clean();
    await db.$disconnect();
  });

  test('guesses from many addresses make the account wait, but not where the owner signed in before', async () => {
    for (const place of ['192.0.2.77', '192.0.2.78']) assert.equal((await verify(PASSWORD, place)).status, 200);
    for (let i = 0; i < 10; i += 1) assert.equal((await verify('wrong password', `198.51.100.${i}`)).status, 401);
    const refused = await verify(PASSWORD, '198.51.100.20');
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.equal((await verify(PASSWORD, '192.0.2.77')).status, 200);
  });

  test('a username with a NUL is refused before it is counted', async () => {
    const before = await db.loginThrottle.count();
    const response = await api.send('POST', '/api/admin/verify', { username: `${username}\x00192.0.2.82`, password: 'wrong password' }, { from: '192.0.2.82' });
    assert.equal(response.status, 400);
    assert.equal(await db.loginThrottle.count(), before);
  });

  test('guesses from one address never keep the owner out, even at a first sign-in', async () => {
    const statuses = [];
    for (let i = 0; i < 12; i += 1) statuses.push((await verify('wrong password', '198.51.100.40')).status);
    assert.deepEqual(statuses, [...Array(10).fill(401), 429, 429]);
    assert.equal((await verify(PASSWORD, '192.0.2.80')).status, 200);
  });

  test('during guesses from many addresses, a password reset lets the owner in at a new address', async () => {
    const guess = async () => { for (let i = 0; i < 10; i += 1) await verify('wrong password', `198.51.100.${i + 50}`); };
    await guess();
    assert.equal((await verify(PASSWORD, '192.0.2.81')).status, 429);
    await saveAdmin(db, { username, password: `${PASSWORD} again` });
    await guess();
    assert.equal((await verify(`${PASSWORD} again`, '192.0.2.81')).status, 200);
  });

  test('being told to wait does not use up an address\'s attempts', async () => {
    for (let i = 0; i < 10; i += 1) await verify('wrong password', `198.51.100.${i + 70}`);
    for (let i = 0; i < 12; i += 1) assert.equal((await verify(PASSWORD, '192.0.2.82')).status, 429);
    const key = createHash('sha256').update(`admin:${username}`).digest('hex');
    await db.loginThrottle.update({ where: { key }, data: { blockedUntil: new Date(0) } });
    assert.equal((await verify(PASSWORD, '192.0.2.82')).status, 200);
  });

  test('a name with no account gets the same answers as a real one', async () => {
    const missing = `${PREFIX}nobody-${randomUUID()}`;
    for (let i = 0; i < 10; i += 1) {
      const [real, made] = [await verify('wrong password', `203.0.113.${i}`), await verify('wrong password', `203.0.113.${i + 10}`, missing)];
      assert.deepEqual([made.status, await made.json()], [real.status, await real.json()]);
    }
    assert.equal((await verify('wrong password', '203.0.113.20')).status, 429);
    assert.equal((await verify('wrong password', '203.0.113.21', missing)).status, 429);
  });

  test('a disabled account can not sign in', async () => {
    await db.adminUser.update({ where: { username }, data: { isActive: false } });
    assert.equal((await verify(PASSWORD, '203.0.113.30')).status, 401);
  });

  test('each attempt logs the account id and address, never the name or password, and ten failures raise one alert', async (t) => {
    const lines: string[] = [];
    t.mock.method(console, 'log', (...parts: unknown[]) => { lines.push(parts.join(' ')); });
    const alerts = t.mock.method(console, 'error', () => {});
    const { id } = await db.adminUser.findUniqueOrThrow({ where: { username } });
    await verify(PASSWORD, '203.0.113.60');
    await verify('wrong password', '203.0.113.60');
    const [ok, failed] = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.deepEqual(ok, { event: 'admin_sign_in', outcome: 'ok', accountId: id, address: '203.0.113.60' });
    assert.deepEqual(failed, { event: 'admin_sign_in', outcome: 'failed', accountId: id, address: '203.0.113.60' });
    for (let i = 0; i < 9; i += 1) await verify('wrong password', '203.0.113.60');
    assert.equal(alerts.mock.callCount(), 1);
    assert.ok(!lines.join('\n').includes(username) && !lines.join('\n').includes('wrong password'));
  });

  test('a session ends after an hour without use, and each request starts the hour again', async () => {
    const { token } = (await (await verify(PASSWORD, '203.0.113.70')).json()) as { token: string };
    const stats = async () => (await api.send('GET', '/api/admin/stats', undefined, { headers: { 'x-admin-key': token } })).status;
    const unusedFor = (minutes: number) =>
      db.adminSession.updateMany({ where: { adminUser: { username } }, data: { lastUsedAt: new Date(Date.now() - minutes * 60_000) } });
    assert.equal(await stats(), 200);
    await unusedFor(55);
    assert.equal(await stats(), 200);
    assert.ok((await db.adminSession.findFirstOrThrow({ where: { adminUser: { username } } })).lastUsedAt.getTime() > Date.now() - 60_000);
    await unusedFor(61);
    assert.equal(await stats(), 401);
    assert.equal(await db.adminSession.count({ where: { adminUser: { username } } }), 0);
  });

  test('what the dashboard asks for by itself is answered, and does not keep an unused session open', async () => {
    const { token } = (await (await verify(PASSWORD, '203.0.113.71')).json()) as { token: string };
    const progress = async () => (await api.send('GET', '/api/admin/sync-status', undefined, { headers: { 'x-admin-key': token, 'x-admin-background': '1' } })).status;
    const unusedSince = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    await db.adminSession.updateMany({ where: { adminUser: { username } }, data: { lastUsedAt: unusedSince(55) } });
    assert.equal(await progress(), 200);
    assert.ok((await db.adminSession.findFirstOrThrow({ where: { adminUser: { username } } })).lastUsedAt < unusedSince(54));
    // A change is someone's work, whatever its header says.
    await api.send('DELETE', '/api/admin/deadlines/no-such-deadline', undefined, { headers: { 'x-admin-key': token, 'x-admin-background': '1' } });
    assert.ok((await db.adminSession.findFirstOrThrow({ where: { adminUser: { username } } })).lastUsedAt > unusedSince(1));
    await db.adminSession.updateMany({ where: { adminUser: { username } }, data: { lastUsedAt: unusedSince(61) } });
    assert.equal(await progress(), 401);
  });

  test('requests sent together on a session that has ended all answer 401', async () => {
    const { id } = await db.adminUser.findUniqueOrThrow({ where: { username } });
    const newSession = (lastUsedAt: Date) => {
      const token = randomUUID();
      return db.adminSession.create({
        data: { tokenHash: createHash('sha256').update(token).digest('hex'), adminUserId: id, lastUsedAt, expiresAt: new Date(Date.now() + 3_600_000) },
      }).then(() => token);
    };
    const ask = async (token: string) => (await api.send('GET', '/api/admin/sync-status', undefined, { headers: { 'x-admin-key': token } })).status;
    for (let round = 0; round < 5; round += 1) {
      const token = await newSession(new Date(Date.now() - 61 * 60_000));
      assert.deepEqual(await Promise.all(Array.from({ length: 6 }, () => ask(token))), Array(6).fill(401));
    }

    // A sign-out that finishes between reading the session and marking it as used.
    const token = await newSession(new Date());
    let asked: Promise<number> | undefined;
    await db.$transaction(async (tx) => {
      await tx.adminSession.deleteMany({ where: { adminUserId: id } });
      asked = ask(token);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    assert.equal(await asked, 401);
  });

  test('a sign-in under way during a password reset does not get a session with the old password', async () => {
    const passwordHash = await hashPassword(`${PASSWORD} again`);
    let signingIn: ReturnType<typeof verify> | undefined;
    await db.$transaction(async (tx) => {
      await tx.adminUser.update({ where: { username }, data: { passwordHash } });
      await tx.adminSession.deleteMany({ where: { adminUser: { username } } });
      // It reads the old password, because the reset isn't saved yet, and has time to check it.
      signingIn = verify(PASSWORD, '203.0.113.80');
      await new Promise((resolve) => setTimeout(resolve, 800));
    });
    assert.equal((await signingIn!).status, 401);
    assert.equal(await db.adminSession.count({ where: { adminUser: { username } } }), 0);
  });

  test('good sign-ins do not use up an address\'s attempts', async () => {
    for (let i = 0; i < 12; i += 1) assert.equal((await verify(PASSWORD, '203.0.113.40')).status, 200);
  });
});
