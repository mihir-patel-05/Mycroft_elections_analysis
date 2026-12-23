import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Router } from 'express';
import { startStaffServer } from '../routes/staff-test-server.js';

const KEY = 'test-only-sync-key-0123456789abcdef';
process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
process.env.SYNC_API_KEY = KEY;

let api: Awaited<ReturnType<typeof startStaffServer>>;
before(async () => {
  const { verifySyncAuth } = await import('./sync-auth.js');
  const router = Router();
  router.use(verifySyncAuth);
  router.get('/ok', (_req, res) => { res.json({ ok: true }); });
  router.get('/broken', (_req, res) => { res.status(500).json({ error: 'broken' }); });
  api = await startStaffServer({ '/sync': router });
});
after(() => api.close());

const get = async (path: string, key: string | undefined, from: string) =>
  (await api.send('GET', `/sync${path}`, undefined, { from, headers: key ? { 'x-sync-key': key } : {} })).status;

test('the right key passes and is never counted, even when the route fails', async () => {
  for (let i = 0; i < 25; i += 1) assert.equal(await get(i % 2 ? '/ok' : '/broken', KEY, '192.0.2.1'), i % 2 ? 200 : 500);
});

test('an address gets 20 wrong or missing keys, then waits, and nobody else does', async () => {
  for (let i = 0; i < 20; i += 1) assert.equal(await get('/ok', i % 2 ? 'wrong' : undefined, '192.0.2.2'), 401);
  assert.equal(await get('/ok', 'wrong', '192.0.2.2'), 429);
  assert.equal(await get('/ok', KEY, '192.0.2.2'), 429);
  assert.equal(await get('/ok', KEY, '192.0.2.3'), 200);
});
