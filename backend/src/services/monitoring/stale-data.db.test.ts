import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { checkFreshness } from './stale-data.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

// The checks run in a schema of their own, so they never touch the real market_ticks or signal_archive, which other
// migrations create with these names.
const SCHEMA = 'stale_data_check_test';

function inSchema(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set('schema', SCHEMA);
  return parsed.toString();
}

test('stale data on Postgres: missing tables are skipped, then real rows decide', { skip: !testDatabaseUrl }, async () => {
  const admin = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const db = new PrismaClient({ datasources: { db: { url: inSchema(testDatabaseUrl!) } } });
  const settings = { enabled: true, ticksMaxHours: 6, archiveDueHourEt: 12, dbSizeAlertBytes: 1024 * 1024 * 1024 * 1024 };
  // 1:00 PM Eastern on Dec 21.
  const now = new Date('2026-12-21T18:00:00Z');
  try {
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.$executeRawUnsafe(`CREATE SCHEMA ${SCHEMA}`);

    const before = await checkFreshness(db, settings, now, now);
    assert.deepEqual(before.missingTables, ['market_ticks', 'signal_archive']);
    assert.deepEqual(before.failed, []);
    assert.deepEqual(before.passed, ['db-size']);

    // The shapes F-20 and F-50 use: a timestamp column `ts` and a date column `day`.
    await admin.$executeRawUnsafe(`CREATE TABLE ${SCHEMA}.market_ticks (market_ticker text NOT NULL, ts timestamptz NOT NULL, seq bigint NOT NULL, price numeric, PRIMARY KEY (market_ticker, ts, seq))`);
    await admin.$executeRawUnsafe(`CREATE TABLE ${SCHEMA}.signal_archive (race_id text NOT NULL, signal text NOT NULL, day date NOT NULL, value numeric, PRIMARY KEY (race_id, signal, day))`);
    await admin.$executeRawUnsafe(`INSERT INTO ${SCHEMA}.market_ticks VALUES ('KXTEST-28', '2026-12-21T10:00:00Z', 1, 0.5), ('KXTEST-28', '2026-12-21T10:30:00Z', 2, 0.51)`);
    await admin.$executeRawUnsafe(`INSERT INTO ${SCHEMA}.signal_archive VALUES ('ZZ-SEN', 'kalshi', '2026-12-20', 0.5)`);

    const stale = await checkFreshness(db, settings, now, now);
    assert.deepEqual(stale.missingTables, []);
    assert.deepEqual(stale.problems.map((problem) => problem.key), ['ticks', 'archive']);
    assert.equal(stale.problems[0].details.lastTick, '2026-12-21T10:30:00.000Z');
    assert.equal(stale.problems[0].details.hours, 7.5);

    await admin.$executeRawUnsafe(`INSERT INTO ${SCHEMA}.market_ticks VALUES ('KXTEST-28', '2026-12-21T17:00:00Z', 3, 0.52)`);
    await admin.$executeRawUnsafe(`INSERT INTO ${SCHEMA}.signal_archive VALUES ('ZZ-SEN', 'kalshi', '2026-12-21', 0.52)`);
    const fresh = await checkFreshness(db, { ...settings, dbSizeAlertBytes: 1 }, now, now);
    assert.deepEqual(fresh.passed, ['ticks', 'archive']);
    assert.deepEqual(fresh.problems.map((problem) => problem.key), ['db-size']);
    assert.ok(Number(fresh.problems[0].details.sizeMb) >= 1);
  } finally {
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`).catch(() => {});
    await db.$disconnect();
    await admin.$disconnect();
  }
});
