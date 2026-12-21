import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Sentry from '@sentry/node';
import { flushSentry, initSentry, reportAlert, reportError, resetSentryForTests, sentryEnabled, sentryOptions } from './sentry.js';

const settings = { dsn: 'https://public@o0.ingest.sentry.io/0', release: 'abc123', environment: 'test' };

test('sentry: without a DSN nothing is loaded', async (t) => {
  resetSentryForTests();
  let loaded = false;
  assert.equal(await initSentry(null, async () => { loaded = true; return Sentry; }), false);
  assert.equal(loaded, false);
  assert.equal(sentryEnabled(), false);
  // Reporting with Sentry off is a no-op, and an alert still reaches the log.
  const errors = t.mock.method(console, 'error', () => {});
  reportError(new Error('x'));
  reportAlert('test', 'Stale data: test', { hours: 7 });
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(await flushSentry(), true);
});

test('sentry: a package that fails to load is logged, and the API carries on', async (t) => {
  resetSentryForTests();
  const warn = t.mock.method(console, 'warn', () => {});
  const started = await initSentry(settings, async () => { throw new Error('Cannot find package'); });
  assert.equal(started, false);
  assert.equal(sentryEnabled(), false);
  assert.equal(warn.mock.callCount(), 1);
});

test('sentry: the options collect nothing about visitors and set release and environment', () => {
  const options = sentryOptions(settings);
  assert.equal(options.release, 'abc123');
  assert.equal(options.environment, 'test');
  assert.equal(options.includeLocalVariables, false);
  assert.equal('tracesSampleRate' in options, false);
  const collection = options.dataCollection;
  assert.equal(collection.userInfo, false);
  assert.equal(collection.cookies, false);
  assert.equal(collection.httpHeaders, false);
  assert.deepEqual(collection.httpBodies, []);
  assert.equal(collection.urlQueryParams, false);
});

test("sentry: the Console integration, which records console calls as breadcrumbs, is left out", () => {
  const defaults = Sentry.getDefaultIntegrations({});
  assert.ok(defaults.some((integration) => integration.name === 'Console'));
  const kept = sentryOptions(settings).integrations(defaults).map((integration) => integration.name);
  assert.equal(kept.includes('Console'), false);
  assert.equal(kept.length, defaults.length - 1);
});

test('sentry: with the real SDK, errors and alerts are sent tagged and scrubbed', async (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const sent: Sentry.Event[] = [];
  const transport = () => ({
    send: async (envelope: unknown) => {
      // An envelope is [headers, [[itemHeaders, payload], ...]].
      for (const [itemHeaders, payload] of (envelope as [unknown, Array<[{ type: string }, Sentry.Event]>])[1]) {
        if (itemHeaders.type === 'event') sent.push(payload);
      }
      return { statusCode: 200 };
    },
    flush: async () => true,
  });
  const realWithTransport = { ...Sentry, init: (options: Sentry.NodeOptions) => Sentry.init({ ...options, transport, defaultIntegrations: false }) };
  try {
    assert.equal(await initSentry(settings, async () => realWithTransport as typeof Sentry), true);
    assert.equal(sentryEnabled(), true);

    Sentry.addBreadcrumb({ category: 'http', data: { url: 'https://api.open.fec.gov/v1/x?api_key=SECRET', 'http.query': 'api_key=SECRET' } });
    reportError(new Error('FEC request to /candidates?api_key=SECRET failed'), { method: 'GET', route: '/api/candidates/:id' });
    reportAlert('ticks', 'Stale data: no Kalshi tick for 7.0 hours', { hours: 7 });
    await flushSentry(2000);

    assert.equal(sent.length, 2);
    const [error, alert] = sent;
    assert.equal(error.release, 'abc123');
    assert.equal(error.environment, 'test');
    assert.deepEqual(error.tags, { method: 'GET', route: '/api/candidates/:id' });
    assert.equal(error.exception?.values?.[0].value, 'FEC request to /candidates failed');
    assert.deepEqual(error.breadcrumbs?.map((crumb) => crumb.data), [{ url: 'https://api.open.fec.gov/v1/x' }]);
    assert.equal(error.user, undefined);

    assert.equal(alert.message, 'Stale data: no Kalshi tick for 7.0 hours');
    assert.equal(alert.level, 'error');
    assert.equal(alert.tags?.alert, 'ticks');
    assert.deepEqual(alert.fingerprint, ['alert', 'ticks']);
  } finally {
    await Sentry.close(1000);
    resetSentryForTests();
  }
});
