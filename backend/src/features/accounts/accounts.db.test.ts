import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { createSession, findSession, hashSessionToken, revokeSession, upsertGoogleUser } from './accounts.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// Fictional Google subjects (principle VIII); every row these tests make starts with this.
const SUB = 'test-accounts-';
const ann = { sub: `${SUB}1`, email: 'ann.alder@example.com', name: 'Ann Alder' };
const DAY = 86_400_000;

describe('accounts and sessions in the database', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const clean = () => db.user.deleteMany({ where: { googleSub: { startsWith: SUB } } });

  beforeEach(clean);
  after(async () => {
    await clean();
    await db.$disconnect();
  });

  test('the first sign-in creates the account, keeping only sub, email and name', async () => {
    const user = await upsertGoogleUser(db, ann);
    assert.equal(user.googleSub, ann.sub);
    assert.equal(user.email, ann.email);
    assert.equal(user.name, ann.name);
    assert.ok(user.lastSignInAt);
    assert.deepEqual(Object.keys(user).sort(), ['createdAt', 'email', 'googleSub', 'id', 'lastSignInAt', 'name', 'updatedAt']);
  });

  test('a later sign-in reuses the account by sub, and follows a changed email and name', async () => {
    const first = await upsertGoogleUser(db, ann);
    const again = await upsertGoogleUser(db, { ...ann, email: 'ann@example.org', name: null });
    assert.equal(again.id, first.id);
    assert.equal(again.email, 'ann@example.org');
    assert.equal(again.name, null);
    assert.equal(await db.user.count({ where: { googleSub: ann.sub } }), 1);
  });

  test('another Google account with the same email is another user', async () => {
    const first = await upsertGoogleUser(db, ann);
    const second = await upsertGoogleUser(db, { ...ann, sub: `${SUB}2` });
    assert.notEqual(second.id, first.id);
  });

  test('a session is found by its token, and only the hash is stored', async () => {
    const user = await upsertGoogleUser(db, ann);
    const now = new Date();
    const { token, expiresAt } = await createSession(db, user.id, 30, now);
    assert.equal(expiresAt.getTime(), now.getTime() + 30 * DAY);
    const stored = await db.userSession.findMany({ where: { userId: user.id } });
    assert.equal(stored.length, 1);
    assert.equal(stored[0].tokenHash, hashSessionToken(token));
    assert.notEqual(stored[0].tokenHash, token);

    const found = await findSession(db, token);
    assert.deepEqual(found?.user, { id: user.id, email: ann.email, name: ann.name });
    assert.equal(found?.expiresAt.getTime(), expiresAt.getTime());
  });

  test('an unknown or missing token finds nothing', async () => {
    assert.equal(await findSession(db, undefined), null);
    assert.equal(await findSession(db, 'no-such-token'), null);
  });

  test('a session expires after its days, and the expired row is deleted', async () => {
    const user = await upsertGoogleUser(db, ann);
    const start = new Date();
    const { token } = await createSession(db, user.id, 30, start);
    assert.ok(await findSession(db, token, new Date(start.getTime() + 29 * DAY)));
    assert.equal(await findSession(db, token, new Date(start.getTime() + 30 * DAY)), null);
    assert.equal(await db.userSession.count({ where: { userId: user.id } }), 0);
  });

  test('using a session doesn\'t extend it, and touches last_used_at at most hourly', async () => {
    const user = await upsertGoogleUser(db, ann);
    const start = new Date();
    const { token, expiresAt } = await createSession(db, user.id, 30, start);
    await findSession(db, token, new Date(start.getTime() + 10 * 60_000));
    let row = await db.userSession.findFirstOrThrow({ where: { userId: user.id } });
    assert.equal(row.lastUsedAt.getTime(), start.getTime());
    const later = new Date(start.getTime() + 2 * 3_600_000);
    await findSession(db, token, later);
    row = await db.userSession.findFirstOrThrow({ where: { userId: user.id } });
    assert.equal(row.lastUsedAt.getTime(), later.getTime());
    assert.equal(row.expiresAt.getTime(), expiresAt.getTime());
  });

  test('a revoked session is refused, and others of the same user are kept', async () => {
    const user = await upsertGoogleUser(db, ann);
    const phone = await createSession(db, user.id, 30);
    const laptop = await createSession(db, user.id, 30);
    await revokeSession(db, phone.token);
    assert.equal(await findSession(db, phone.token), null);
    assert.ok(await findSession(db, laptop.token));
    await revokeSession(db, phone.token);
    await revokeSession(db, undefined);
  });

  test('signing in clears other people\'s expired sessions', async () => {
    const user = await upsertGoogleUser(db, ann);
    const long = new Date(Date.now() - 40 * DAY);
    await createSession(db, user.id, 30, long);
    await createSession(db, user.id, 30);
    assert.equal(await db.userSession.count({ where: { userId: user.id } }), 1);
  });

  test('deleting a user deletes its sessions', async () => {
    const user = await upsertGoogleUser(db, ann);
    await createSession(db, user.id, 30);
    await db.user.delete({ where: { id: user.id } });
    assert.equal(await db.userSession.count({ where: { userId: user.id } }), 0);
  });
});
