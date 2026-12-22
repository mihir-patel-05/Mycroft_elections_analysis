import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFreshness, easternDateAndHour, REPEAT_ALERT_MS, StaleDataMonitor, type RawQueryable } from './stale-data.js';

interface FakeData {
  tables?: string[];
  lastTick?: Date | null;
  archiveDays?: string[];
  sizeBytes?: number;
  lastGoodNews?: Date | null;
  newestNews?: { status: string; reason: string | null };
  fail?: RegExp;
}

/** Answers the monitor's few queries from plain values, by the text of the SQL. */
function fakeDb(data: FakeData) {
  const queries: string[] = [];
  const db: RawQueryable = {
    $queryRaw: async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      queries.push(sql);
      if (data.fail?.test(sql)) throw new Error('Invalid `prisma.$queryRaw()` invocation:\n\nconnection refused');
      if (sql.includes('to_regclass')) return [{ present: (data.tables ?? []).includes(values[0] as string) }] as T;
      if (sql.includes('max(ts)')) return [{ last: data.lastTick ?? null }] as T;
      if (sql.includes('signal_archive')) return [{ present: (data.archiveDays ?? []).includes(values[0] as string) }] as T;
      if (sql.includes('max(run.completed_at)')) return [{ last: data.lastGoodNews ?? null }] as T;
      if (sql.includes('run.error_summary')) return (data.newestNews ? [data.newestNews] : []) as T;
      if (sql.includes('pg_database_size')) return [{ bytes: BigInt(data.sizeBytes ?? 0) }] as T;
      throw new Error(`unexpected query ${sql}`);
    },
  };
  return { db, queries };
}

// The 2028 news check has its own test: it needs that news turned on.
const allOn = { enabled: true, ticksMaxHours: 6, archiveDueHourEt: 12, dbSizeAlertBytes: 3584 * 1024 * 1024, news2028MaxHours: null };
// 1:00 PM Eastern (standard time) on Dec 21.
const afternoon = new Date('2026-12-21T18:00:00Z');
const morning = new Date('2026-12-21T14:00:00Z');
const bootedAt = new Date('2026-12-21T09:00:00Z');
const hours = (h: number) => new Date(afternoon.getTime() - h * 3600 * 1000);

test('stale data: Eastern date and hour, across midnight UTC and daylight time', () => {
  assert.deepEqual(easternDateAndHour(new Date('2026-12-21T18:00:00Z')), { date: '2026-12-21', hour: 13 });
  assert.deepEqual(easternDateAndHour(new Date('2026-12-22T03:30:00Z')), { date: '2026-12-21', hour: 22 });
  assert.deepEqual(easternDateAndHour(new Date('2026-07-04T04:30:00Z')), { date: '2026-07-04', hour: 0 });
  assert.deepEqual(easternDateAndHour(new Date('2026-07-04T03:59:00Z')), { date: '2026-07-03', hour: 23 });
});

test('stale data: everything fresh passes', async () => {
  const { db } = fakeDb({ tables: ['market_ticks', 'signal_archive'], lastTick: hours(1), archiveDays: ['2026-12-21'], sizeBytes: 500 * 1024 * 1024 });
  const report = await checkFreshness(db, allOn, afternoon, bootedAt);
  assert.deepEqual(report, { problems: [], passed: ['ticks', 'archive', 'db-size'], missingTables: [], failed: [] });
});

test('stale data: old ticks, a missing archive day and a big database are each a problem', async () => {
  const { db } = fakeDb({ tables: ['market_ticks', 'signal_archive'], lastTick: hours(7), archiveDays: ['2026-12-20'], sizeBytes: 4000 * 1024 * 1024 });
  const report = await checkFreshness(db, allOn, afternoon, bootedAt);
  assert.deepEqual(report.problems.map((problem) => problem.key), ['ticks', 'archive', 'db-size']);
  assert.equal(report.problems[0].message, 'Stale data: no Kalshi tick in market_ticks for 7.0 hours (threshold 6)');
  assert.deepEqual(report.problems[0].details, { lastTick: hours(7).toISOString(), hours: 7, thresholdHours: 6 });
  assert.equal(report.problems[1].message, 'Stale data: no signal_archive row for 2026-12-21 by 12:00 Eastern');
  assert.equal(report.problems[2].message, 'Database is 4000 MB, past the 3584 MB alert line');
});

test('stale data: an empty tick table counts from boot, not from zero', async () => {
  const fresh = fakeDb({ tables: ['market_ticks'], lastTick: null });
  const settings = { ...allOn, archiveDueHourEt: null, dbSizeAlertBytes: null };
  assert.deepEqual((await checkFreshness(fresh.db, settings, afternoon, hours(2))).passed, ['ticks']);
  const report = await checkFreshness(fresh.db, settings, afternoon, hours(6.5));
  assert.equal(report.problems[0].message, 'Stale data: market_ticks has no rows 6.5 hours after api started (threshold 6)');
});

test("stale data: the archive isn't checked before its hour", async () => {
  const { db, queries } = fakeDb({ tables: ['signal_archive'], archiveDays: [] });
  const report = await checkFreshness(db, { ...allOn, ticksMaxHours: null, dbSizeAlertBytes: null }, morning, bootedAt);
  assert.deepEqual(report, { problems: [], passed: [], missingTables: [], failed: [] });
  assert.equal(queries.length, 0);
});

test("stale data: tables that don't exist yet are skipped, not reported", async () => {
  const { db, queries } = fakeDb({ tables: [], sizeBytes: 1 });
  const report = await checkFreshness(db, allOn, afternoon, new Date(0));
  assert.deepEqual(report, { problems: [], passed: ['db-size'], missingTables: ['market_ticks', 'signal_archive'], failed: [] });
  assert.equal(queries.some((sql) => sql.includes('max(ts)') || sql.includes('FROM signal_archive')), false);
});

test('stale data: checks that are off make no query', async () => {
  const { db, queries } = fakeDb({});
  await checkFreshness(db, { enabled: true, ticksMaxHours: null, archiveDueHourEt: null, dbSizeAlertBytes: null, news2028MaxHours: null }, afternoon, bootedAt);
  assert.equal(queries.length, 0);
});

test('stale data: a query that fails is reported as not run, and the other checks still run', async () => {
  const { db } = fakeDb({ tables: ['market_ticks', 'signal_archive'], fail: /max\(ts\)/, archiveDays: ['2026-12-21'], sizeBytes: 1 });
  const report = await checkFreshness(db, allOn, afternoon, bootedAt);
  assert.deepEqual(report.failed, [{ key: 'ticks', reason: 'connection refused' }]);
  assert.deepEqual(report.passed, ['archive', 'db-size']);
});

test('stale data: 2028 news alerts when the last good search is too old, and says why the newest one ended badly', async () => {
  const settings = { enabled: true, ticksMaxHours: null, archiveDueHourEt: null, dbSizeAlertBytes: null, news2028MaxHours: 36 };
  const check = (data: FakeData, startedAt = bootedAt) => checkFreshness(fakeDb(data).db, settings, afternoon, startedAt);
  const failed = { status: 'FAILED', reason: 'Apify returned no results' };

  assert.deepEqual((await check({ lastGoodNews: hours(35), newestNews: failed })).passed, ['news-2028'], 'one bad day is not an alert');
  const old = await check({ lastGoodNews: hours(50), newestNews: failed });
  assert.equal(old.problems[0].message, 'Stale data: the last good search for 2028 news was 50.0 hours ago (threshold 36). The newest one failed: Apify returned no results');
  const skipped = await check({ lastGoodNews: hours(50), newestNews: { status: 'CANCELLED', reason: 'The 30-day news budget has $0.00 left' } });
  assert.match(skipped.problems[0].message, /The newest one was skipped: The 30-day news budget/);
  assert.match((await check({ lastGoodNews: hours(50), newestNews: { status: 'SUCCEEDED', reason: null } })).problems[0].message, /\(threshold 36\)$/);

  assert.deepEqual((await check({})).passed, ['news-2028'], 'none yet, and api just started');
  assert.equal((await check({}, hours(40))).problems[0].message, 'Stale data: no search for 2028 news has succeeded 40.0 hours after api started (threshold 36)');
});

test('stale data: the monitor alerts once, repeats every six hours, and says when it clears', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const data: FakeData = { tables: ['market_ticks'], lastTick: hours(7) };
  const { db } = fakeDb(data);
  const alerts: string[] = [];
  const monitor = new StaleDataMonitor(db, { ...allOn, archiveDueHourEt: null, dbSizeAlertBytes: null }, bootedAt, (key) => alerts.push(key));

  await monitor.run(afternoon);
  await monitor.run(new Date(afternoon.getTime() + 30 * 60_000));
  assert.deepEqual(alerts, ['ticks']);
  await monitor.run(new Date(afternoon.getTime() + REPEAT_ALERT_MS));
  assert.deepEqual(alerts, ['ticks', 'ticks']);

  data.lastTick = new Date(afternoon.getTime() + REPEAT_ALERT_MS);
  await monitor.run(new Date(afternoon.getTime() + REPEAT_ALERT_MS + 60_000));
  assert.equal(log.mock.calls.at(-1)?.arguments[0], '✅ Stale-data check (ticks) is back to normal');
  // A new problem after it cleared alerts at once.
  data.lastTick = hours(0);
  await monitor.run(new Date(afternoon.getTime() + REPEAT_ALERT_MS + 7 * 3600 * 1000));
  assert.deepEqual(alerts, ['ticks', 'ticks', 'ticks']);
});

test('stale data: a missing table is logged once per process', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const { db } = fakeDb({ tables: [] });
  const monitor = new StaleDataMonitor(db, { ...allOn, archiveDueHourEt: null, dbSizeAlertBytes: null }, bootedAt, () => assert.fail('no alert'));
  await monitor.run(afternoon);
  await monitor.run(afternoon);
  assert.equal(log.mock.callCount(), 1);
  assert.match(String(log.mock.calls[0].arguments[0]), /market_ticks doesn't exist yet/);
});
