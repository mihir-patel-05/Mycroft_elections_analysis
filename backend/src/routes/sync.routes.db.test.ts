import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Request, Response } from 'express';
import { holdTestLock, testDatabase } from '../utils/test-database.js';

// The lease goes through the app's own database client, so this test points it at the test database first.
const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const skip = !testDatabaseUrl;
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
const { oneFecSync } = await import('./sync.routes.js');
const { prisma } = await import('../config/database.js');

const clear = () => prisma.syncLease.deleteMany({ where: { name: 'fec-full' } });
let unlock = async () => {};
before(async () => {
  if (!testDatabaseUrl) return;
  unlock = await holdTestLock(testDatabaseUrl, 'fec-full');
  await clear();
});
after(async () => {
  if (!skip) await clear();
  await unlock();
  await prisma.$disconnect();
});

async function call(handler: (req: Request, res: Response) => Promise<unknown>, body: unknown = {}) {
  let status = 200;
  const res = { status: (code: number) => { status = code; return res; }, json: () => res } as unknown as Response;
  await oneFecSync(handler)({ body } as Request, res).catch(() => { status = -1; });
  return status;
}

test('two small FEC syncs never run at once, and the lease is given back even after an error', { skip }, async () => {
  let finish = () => {};
  const started = new Promise<void>((resolve) => {
    void call(() => { resolve(); return new Promise<void>((done) => { finish = done; }); });
  });
  await started;
  assert.equal(await call(async () => assert.fail('must not run')), 409);
  finish();
  for (let tries = 0; tries < 50 && (await prisma.syncLease.count({ where: { name: 'fec-full' } })) > 0; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await call(async () => { throw new Error('failed'); }), -1);
  assert.equal(await call(async () => {}), 200);
});

test('a page count out of range is refused before anything runs', { skip }, async () => {
  for (const maxPages of [0, -1, 1.5, 51, 1e9, 'all', '', [], {}]) assert.equal(await call(async () => assert.fail('must not run'), { maxPages }), 400, JSON.stringify(maxPages));
  for (const maxPages of [undefined, null, 1, 50, '5']) assert.equal(await call(async () => {}, { maxPages }), 200, String(maxPages));
});
