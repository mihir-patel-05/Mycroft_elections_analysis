import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { checkDatabase, type Queryable } from './readiness.js';

const answering: Queryable = { $queryRaw: async <T>() => [{ '?column?': 1 }] as T };
const failing: Queryable = { $queryRaw: async () => { throw new Error("Can't reach database server at `db:5432`"); } };
const hanging: Queryable = { $queryRaw: () => new Promise(() => {}) };

test('readiness: ready when the query answers', async () => {
  assert.deepEqual(await checkDatabase(answering), { ok: true });
});

test('readiness: not ready when the query fails, with the reason kept for the log', async () => {
  assert.deepEqual(await checkDatabase(failing), { ok: false, reason: "Can't reach database server at `db:5432`" });
});

test('readiness: a query that hangs counts as down after the time limit', async () => {
  const started = Date.now();
  assert.deepEqual(await checkDatabase(hanging, 50), { ok: false, reason: 'no answer within 50 ms' });
  assert.ok(Date.now() - started < 1000);
});

test('readiness: a database nobody listens on is not ready', async () => {
  // Port 1 refuses connections at once on any machine.
  const db = new PrismaClient({ datasources: { db: { url: 'postgresql://nobody:nothing@127.0.0.1:1/none?connect_timeout=2' } } });
  try {
    const result = await checkDatabase(db, 10_000);
    assert.equal(result.ok, false);
  } finally {
    await db.$disconnect();
  }
});
