import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { acquireSyncLease, recoverStaleSyncLogs, releaseHeldSyncLeases, releaseSyncLease, renew } from './sync-lock.service.js';
import { holdTestLock, testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const skip = !testDatabaseUrl;
const NAME = 'test-sync-lock';
const MARK = { test: NAME };
const MINUTE = 60_000;
let db: PrismaClient;
let unlock = async () => {};

const expiry = async (name = NAME) => (await db.syncLease.findUnique({ where: { name } }))?.expiresAt.getTime() ?? null;
const log = (syncType: string, startedAt = new Date(Date.now() - 1000)) => db.syncLog.create({ data: { syncType, status: 'running', startedAt, metadata: MARK } });
const statusOf = async (id: string) => (await db.syncLog.findUniqueOrThrow({ where: { id } })).status;
const clear = async () => {
  await releaseHeldSyncLeases();
  await db.syncLease.deleteMany({ where: { name: { in: [NAME, 'fec-full', 'fec-schedule-e'] } } });
  await db.syncLog.deleteMany({ where: { metadata: { equals: MARK } } });
};

before(async () => {
  if (!testDatabaseUrl) return;
  db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  unlock = await holdTestLock(testDatabaseUrl, 'fec-full');
});
beforeEach(async () => { if (!skip) await clear(); });
after(async () => {
  if (skip) return;
  await clear();
  await unlock();
  await db.$disconnect();
});

test('one holder at a time; a lease that ran out can be taken at once', { skip }, async () => {
  const first = await acquireSyncLease(NAME, 30 * MINUTE, db);
  assert.ok(first);
  assert.equal(await acquireSyncLease(NAME, 30 * MINUTE, db), null);
  await db.syncLease.update({ where: { name: NAME }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const second = await acquireSyncLease(NAME, 30 * MINUTE, db);
  assert.ok(second);
  // The first holder can no longer release or renew it.
  await releaseSyncLease(NAME, first, db);
  await renew(NAME, first, db);
  assert.ok((await expiry())! > Date.now());
  await releaseSyncLease(NAME, second, db);
  assert.equal(await expiry(), null);
});

test('without a length the lease is short, and renewing keeps it alive', { skip }, async () => {
  const token = await acquireSyncLease(NAME, undefined, db);
  assert.ok(token);
  const left = (await expiry())! - Date.now();
  assert.ok(left > 10 * MINUTE && left <= 15 * MINUTE, `${left} ms`);
  await db.syncLease.update({ where: { name: NAME }, data: { expiresAt: new Date(Date.now() + 1000) } });
  await renew(NAME, token, db);
  assert.ok((await expiry())! - Date.now() > 14 * MINUTE);
});

test('a shutdown gives back its leases and closes the logs of the syncs it cut off', { skip }, async () => {
  await acquireSyncLease('fec-full', undefined, db);
  await acquireSyncLease(NAME, 30 * MINUTE, db);
  const [full, outside] = [await log('full'), await log('outside-spending')];
  await releaseHeldSyncLeases();
  assert.deepEqual([await expiry('fec-full'), await expiry()], [null, null]);
  assert.equal(await statusOf(full.id), 'failed');
  // This process did not hold the outside-spending lease: another one may be running it.
  assert.equal(await statusOf(outside.id), 'running');
});

test('after a crash, a log with no live lease is closed; one whose lease is live is left alone', { skip }, async () => {
  await acquireSyncLease('fec-schedule-e', 30 * MINUTE, db);
  const [full, outside, other] = [await log('full'), await log('outside-spending'), await log('something-else')];
  await recoverStaleSyncLogs(db);
  assert.deepEqual([await statusOf(full.id), await statusOf(outside.id), await statusOf(other.id)], ['failed', 'running', 'running']);
});
