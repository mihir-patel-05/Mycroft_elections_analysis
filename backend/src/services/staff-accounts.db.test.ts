import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { passwordMatches } from './passwords.js';
import { saveAdmin, saveResearcher, StaffAccountError } from './staff-accounts.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const PREFIX = 'test-staff-accounts-';
const OLD = 'the first fictional password';
const NEW = 'the second fictional password';

describe('creating and resetting admin and researcher accounts', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const clean = async () => {
    await db.adminUser.deleteMany({ where: { username: { startsWith: PREFIX } } });
    await db.researcherUser.deleteMany({ where: { email: { startsWith: PREFIX } } });
  };
  let name: string;
  beforeEach(async () => {
    await clean();
    name = `${PREFIX}${randomUUID()}`;
  });
  after(async () => {
    await clean();
    await db.$disconnect();
  });

  test('a new password ends that admin\'s sessions and nobody else\'s', async () => {
    const admin = await saveAdmin(db, { username: name, password: OLD });
    const other = await saveAdmin(db, { username: `${name}-other`, password: OLD });
    for (const adminUserId of [admin.id, other.id]) {
      await db.adminSession.create({ data: { tokenHash: randomUUID(), adminUserId, expiresAt: new Date(Date.now() + 60_000) } });
    }
    const reset = await saveAdmin(db, { username: name, password: NEW });
    assert.equal(reset.id, admin.id);
    assert.equal(await passwordMatches(NEW, reset.passwordHash), true);
    assert.equal(await db.adminSession.count({ where: { adminUserId: admin.id } }), 0);
    assert.equal(await db.adminSession.count({ where: { adminUserId: other.id } }), 1);
  });

  test('a new password ends a researcher\'s tokens and keeps their name', async () => {
    const email = `${name}@example.com`;
    const first = await saveResearcher(db, { email, password: OLD, name: 'Ann Alder' });
    const reset = await saveResearcher(db, { email: email.toUpperCase(), password: NEW });
    assert.equal(reset.id, first.id);
    assert.ok(reset.tokenVersion > first.tokenVersion);
    assert.equal(reset.name, 'Ann Alder');
  });

  test('a disabled account stays disabled, with its old password, unless reactivation is asked for', async () => {
    const email = `${name}@example.com`;
    await saveAdmin(db, { username: name, password: OLD });
    await saveResearcher(db, { email, password: OLD });
    await db.adminUser.update({ where: { username: name }, data: { isActive: false } });
    await db.researcherUser.update({ where: { email }, data: { isActive: false } });

    await assert.rejects(saveAdmin(db, { username: name, password: NEW }), /--reactivate/);
    await assert.rejects(saveResearcher(db, { email, password: NEW }), /--reactivate/);
    const admin = await db.adminUser.findUniqueOrThrow({ where: { username: name } });
    assert.equal(admin.isActive, false);
    assert.equal(await passwordMatches(OLD, admin.passwordHash), true);

    assert.equal((await saveAdmin(db, { username: name, password: NEW }, { reactivate: true })).isActive, true);
    assert.equal((await saveResearcher(db, { email, password: NEW }, { reactivate: true })).isActive, true);
  });

  test('short, over-long and example passwords are refused before anything is written', async () => {
    for (const password of [undefined, 'short', 'x'.repeat(73), 'replace-with-at-least-16-random-characters']) {
      await assert.rejects(saveAdmin(db, { username: name, password }), StaffAccountError);
      await assert.rejects(saveResearcher(db, { email: `${name}@example.com`, password }), StaffAccountError);
    }
    assert.equal(await db.adminUser.count({ where: { username: name } }), 0);
  });
});
