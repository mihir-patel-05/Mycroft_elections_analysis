import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskSecrets, scrubBreadcrumb, scrubEvent, stripQuery, stripUrlsInText } from './scrub.js';

test('scrub: query strings and fragments come off URLs', () => {
  assert.equal(stripQuery('https://api.example.com/api/v1/races?state=PA&q=main+street#top'), 'https://api.example.com/api/v1/races');
  assert.equal(stripQuery('/api/districts/lookup?address=1+Main+St'), '/api/districts/lookup');
  assert.equal(stripQuery('/api/health/ready'), '/api/health/ready');
  assert.equal(stripQuery('/page#section'), '/page');
});

test('scrub: secret-looking parameters are masked in text', () => {
  assert.equal(
    maskSecrets('GET https://api.open.fec.gov/v1/candidates/?api_key=ABCDEF123&cycle=2026 failed'),
    'GET https://api.open.fec.gov/v1/candidates/?api_key=[redacted]&cycle=2026 failed',
  );
  assert.equal(maskSecrets('token=abc password=hunter2 Signature=xyz'), 'token=[redacted] password=[redacted] Signature=[redacted]');
  // Words that merely end in "key" are left alone.
  assert.equal(maskSecrets('monkey=1 sort_key=name'), 'monkey=1 sort_key=name');
});

test('scrub: the request keeps only its method and the path, never body, cookies, headers or query', () => {
  const event = scrubEvent({
    request: {
      method: 'POST',
      url: 'https://api.example.com/api/auth/researcher/login?next=%2Fresearch',
      data: { username: 'a', password: 'b' },
      cookies: { session: 'secret' },
      headers: { authorization: 'Bearer x', cookie: 'session=secret', 'x-api-key': 'k' },
      query_string: 'next=%2Fresearch',
      env: { REMOTE_ADDR: '203.0.113.9' },
    },
    user: { ip_address: '203.0.113.9' },
  });
  assert.deepEqual(event.request, { method: 'POST', url: 'https://api.example.com/api/auth/researcher/login' });
  assert.equal('user' in event, false);
});

test('scrub: messages, log entries and exception text lose quoted query strings and secrets', () => {
  const event = scrubEvent({
    message: 'failed ?token=abc for /api/districts/lookup?address=1+Main+St',
    logentry: { message: 'fetch %s', formatted: 'fetch /x?api_key=1', params: ['/x?api_key=1'] },
    exception: { values: [{ type: 'Error', value: 'Request to https://api.open.fec.gov/v1/candidates?api_key=SECRET failed' }, { type: 'Error' }] },
  });
  assert.equal(event.message, 'failed ?token=[redacted] for /api/districts/lookup');
  assert.deepEqual(event.logentry, { message: 'fetch %s', formatted: 'fetch /x' });
  assert.equal(event.exception?.values?.[0].value, 'Request to https://api.open.fec.gov/v1/candidates failed');
  assert.deepEqual(event.exception?.values?.[1], { type: 'Error' });
});

test('scrub: breadcrumbs keep the address without its query and drop bodies', () => {
  const crumb = scrubBreadcrumb({
    category: 'http',
    message: 'GET /x?key=1',
    data: { url: 'https://api.open.fec.gov/v1/x?api_key=SECRET', 'http.query': 'api_key=SECRET', 'http.fragment': '#a', method: 'GET', status_code: 200, body: '{}' },
  });
  assert.deepEqual(crumb, {
    category: 'http',
    message: 'GET /x',
    data: { url: 'https://api.open.fec.gov/v1/x', method: 'GET', status_code: 200 },
  });
  const navigation = scrubBreadcrumb({ category: 'navigation', data: { from: '/a?q=1', to: '/b#c' } });
  assert.deepEqual(navigation?.data, { from: '/a', to: '/b' });
  const event = scrubEvent({ breadcrumbs: [{ data: { url: '/y?token=1' } }] });
  assert.deepEqual(event.breadcrumbs, [{ data: { url: '/y' } }]);
});

test('scrub: console breadcrumbs are dropped, and console arguments removed from any other', () => {
  assert.equal(scrubBreadcrumb({ category: 'console', level: 'log', message: 'GET /api/districts/lookup?address=1+Main+St', data: { arguments: ['1 Main St'] } }), null);
  assert.deepEqual(scrubBreadcrumb({ category: 'custom', data: { arguments: ['1 Main St'], step: 2 } }), { category: 'custom', data: { step: 2 } });
  const event = scrubEvent({ breadcrumbs: [{ category: 'console', message: 'x' }, { category: 'http', data: { url: '/y' } }] });
  assert.deepEqual(event.breadcrumbs, [{ category: 'http', data: { url: '/y' } }]);
});

test('scrub: URLs inside text lose their query strings and fragments', () => {
  assert.equal(stripUrlsInText('GET /api/districts/lookup?address=1+Main+St 200'), 'GET /api/districts/lookup 200');
  assert.equal(stripUrlsInText('see https://w.example/race#map and /replay?t=1'), 'see https://w.example/race and /replay');
  assert.equal(stripUrlsInText('no url here?'), 'no url here?');
  assert.deepEqual(scrubBreadcrumb({ category: 'http', message: '/api/districts/lookup?address=1+Main+St' }), { category: 'http', message: '/api/districts/lookup' });
});

test('scrub: the input is not changed', () => {
  const input = { request: { url: '/a?b=1', headers: { cookie: 'x' } }, user: { id: 1 } };
  scrubEvent(input);
  assert.deepEqual(input, { request: { url: '/a?b=1', headers: { cookie: 'x' } }, user: { id: 1 } });
});
