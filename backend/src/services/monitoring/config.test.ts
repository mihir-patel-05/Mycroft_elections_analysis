import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMonitoringConfig } from './config.js';

test('monitoring: with nothing set, Sentry is off and the stale-data checks use their defaults', () => {
  const config = readMonitoringConfig({});
  assert.equal(config.sentry, null);
  assert.deepEqual(config.staleData, {
    enabled: true,
    // The tick check waits for the live feed.
    ticksMaxHours: null,
    archiveDueHourEt: 12,
    dbSizeAlertBytes: 3584 * 1024 * 1024,
    // So does the 2028 news check, for that news.
    news2028MaxHours: null,
  });
  assert.deepEqual(config.problems, []);
});

test('monitoring: an empty DSN keeps Sentry off', () => {
  assert.equal(readMonitoringConfig({ SENTRY_DSN: '' }).sentry, null);
  assert.equal(readMonitoringConfig({ SENTRY_DSN: '   ' }).sentry, null);
});

test("monitoring: Sentry's release and environment fall back to Railway's variables", () => {
  const dsn = 'https://public@o1.ingest.sentry.io/1';
  assert.deepEqual(
    readMonitoringConfig({ SENTRY_DSN: dsn, RAILWAY_GIT_COMMIT_SHA: 'abc123', RAILWAY_ENVIRONMENT_NAME: 'production', NODE_ENV: 'production' }).sentry,
    { dsn, release: 'abc123', environment: 'production' },
  );
  assert.deepEqual(
    readMonitoringConfig({ SENTRY_DSN: dsn, SENTRY_RELEASE: 'v1', SENTRY_ENVIRONMENT: 'staging', RAILWAY_GIT_COMMIT_SHA: 'abc123' }).sentry,
    { dsn, release: 'v1', environment: 'staging' },
  );
  assert.deepEqual(readMonitoringConfig({ SENTRY_DSN: dsn, NODE_ENV: 'test' }).sentry, { dsn, release: undefined, environment: 'test' });
});

test('monitoring: the tick check runs only with the live feed on, and each threshold can be turned off', () => {
  assert.equal(readMonitoringConfig({ KALSHI_LIVE_ENABLED: 'true' }).staleData.ticksMaxHours, 6);
  assert.equal(readMonitoringConfig({ KALSHI_LIVE_ENABLED: 'true', STALE_TICKS_MAX_HOURS: '1.5' }).staleData.ticksMaxHours, 1.5);
  const off = readMonitoringConfig({
    KALSHI_LIVE_ENABLED: 'true',
    STALE_TICKS_MAX_HOURS: 'off',
    SIGNAL_ARCHIVE_DUE_HOUR_ET: 'OFF',
    DB_SIZE_ALERT_MB: '0',
    STALE_DATA_ALERTS_ENABLED: 'false',
  }).staleData;
  assert.deepEqual(off, { enabled: false, ticksMaxHours: null, archiveDueHourEt: null, dbSizeAlertBytes: null, news2028MaxHours: null });
});

test('monitoring: the 2028 news check runs only with that news on, and can be turned off', () => {
  const hours = (settings: NodeJS.ProcessEnv) => readMonitoringConfig(settings).staleData.news2028MaxHours;
  assert.equal(hours({ NEWS_2028_ENABLED: 'true' }), 36);
  assert.equal(hours({ NEWS_2028_ENABLED: 'true', NEWS_2028_MAX_HOURS: '48' }), 48);
  assert.equal(hours({ NEWS_2028_ENABLED: 'true', NEWS_2028_MAX_HOURS: 'off' }), null);
  assert.equal(hours({ NEWS_2028_ENABLED: 'false', NEWS_2028_MAX_HOURS: '48' }), null);
});

test('monitoring: a bad value turns off only its own check and is reported', () => {
  const config = readMonitoringConfig({ KALSHI_LIVE_ENABLED: 'true', STALE_TICKS_MAX_HOURS: 'six', SIGNAL_ARCHIVE_DUE_HOUR_ET: '25', DB_SIZE_ALERT_MB: '100' });
  assert.equal(config.staleData.ticksMaxHours, null);
  assert.equal(config.staleData.archiveDueHourEt, null);
  assert.equal(config.staleData.dbSizeAlertBytes, 100 * 1024 * 1024);
  assert.equal(config.staleData.enabled, true);
  assert.equal(config.problems.length, 2);
  assert.equal(config.problems[0], 'STALE_TICKS_MAX_HOURS: expected a number or "off"', 'named, never quoted');
  assert.match(config.problems[1], /^SIGNAL_ARCHIVE_DUE_HOUR_ET/);
});
