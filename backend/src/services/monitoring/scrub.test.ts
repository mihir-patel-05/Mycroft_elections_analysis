import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskSecrets, scrubBreadcrumb, scrubEvent, scrubText, stripQuery, stripUrlsInText } from './scrub.js';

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

// Made-up values, joined here so that no scanner takes them for real ones.
const made = (...parts: string[]) => parts.join('');
const APIFY = made('apify_', 'api_', 'Zq1Zq2Zq3Zq4Zq5Zq6');
const ANTHROPIC = made('sk-', 'ant-', 'api03-Zq1_Zq2-Zq3Zq4');
const WEB_TOKEN = made('eyJ', 'hbGciOiJIUzI1NiJ9', '.eyJ', 'zdWIiOiIxMjM0In0', '.c2lnbmF0dXJl');
const PEM = made('-----BEGIN ', 'PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIZq1Zq2Zq3\n-----END ', 'PRIVATE KEY-----');

test('scrub: secrets are removed from text whatever form they come in', () => {
  const cases: Array<[text: string, secret: string]> = [
    ['connect to postgresql://app:hunter2pass@db.example:5432/main failed', 'hunter2'],
    ['connect to postgres://app:p#ss?w@rd@db.example/main failed', 'p#ss'],
    ['connect to postgres://app:p#ss?w@rd@db.example/main failed', 'rd@'],
    ['redis://:hunter2pass@cache.example:6379', 'hunter2'],
    ['{"Authorization":"Bearer abc123def456ghi"}', 'abc123'],
    ['authorization: Bearer abc123def456ghi', 'abc123'],
    ['Authorization: Basic YWRtaW46aHVudGVyMg==', 'YWRtaW'],
    ['x-api-key: abc123def456ghi', 'abc123'],
    ['Headers.append: "Bearer abc123def\n456ghi" is an invalid header value', '456ghi'],
    [`Apify said ${APIFY} is wrong`, 'Zq1'],
    [`Anthropic said ${ANTHROPIC} is wrong`, 'Zq'],
    [`cookie was ${WEB_TOKEN}`, 'c2lnbm'],
    [`could not read ${PEM} here`, 'MC4CAQ'],
    [`could not read ${PEM.slice(0, 50)}`, 'MC4CAQ'],
    ['{"apiKey":"abc123","year":2028}', 'abc123'],
    ['{\\"client_secret\\":\\"abc123\\"}', 'abc123'],
    ["{ password: 'hunter2', accessToken: 'abc123' }", 'hunter2'],
    ["{ password: 'hunter2', accessToken: 'abc123' }", 'abc123'],
    ['ANTHROPIC_API_KEY=abc123 was refused', 'abc123'],
  ];
  for (const [text, secret] of cases) {
    const masked = maskSecrets(text, {});
    assert(!masked.includes(secret), masked);
    assert(masked.includes('[redacted]'), masked);
    assert(!scrubText(text).includes(secret), text);
  }
  assert.equal(maskSecrets('connect to postgresql://app:hunter2pass@db.example:5432/main failed', {}), 'connect to postgresql://[redacted]@db.example:5432/main failed');
  assert.equal(maskSecrets('{"apiKey":"abc123","year":2028}', {}), '{"apiKey":"[redacted]","year":2028}');
});

test('scrub: ordinary messages come through unchanged', () => {
  for (const text of [
    'Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON',
    'Invalid token: expired', 'Password must be at least 12 characters', 'the bearer of bad news said so', 'Bearer token is missing',
    'basic economic questions about 2028', 'basic well-known-things2028', 'sort_key=name monkey=1', '{"key":"PA-07","race":"PA-SEN"}', '{"tokens":120,"keys":["a","b"]}',
    'Can\'t reach database server at `db.internal:5432`', 'see https://example.com/@name/post and mail someone@example.com', 'http://localhost:3000/@vite/client',
    'Kalshi REST returned 429', 'KXPRESSTATE-PA-28 at 0.5400', 'the Anthropic API answered with error 529', 'ANTHROPIC_API_KEY is not set',
    'Apify run aB3dE5fG7hI9jK1lM ended FAILED', 'The model ran out of output tokens', 'Budget has $0.95 left; minimum 26 (30-day)',
  ]) assert.equal(maskSecrets(text, {}), text);
});

test('scrub: the configured secrets are removed by their exact value, even in part, and short or public settings are not', () => {
  const settings = {
    ANTHROPIC_API_KEY: 'plain words as a key\n', ADMIN_PASSWORD: 'correct-horse', KALSHI_PRIVATE_KEY: PEM.replaceAll('\n', '\\n'), FEC_API_KEY: 'DEMO',
    GOOGLE_CLIENT_ID: 'public-client-id', NODE_ENV: 'production',
  };
  assert.equal(maskSecrets('a plain words as a key b correct-horse c', settings), 'a [redacted] b [redacted] c');
  assert.equal(maskSecrets('part: MC4CAQAwBQYDK2VwBCIEIZq1Zq2Zq3', settings), 'part: [redacted]');
  assert.equal(maskSecrets('DEMO public-client-id in production', settings), 'DEMO public-client-id in production');
});

test('scrub: extra, contexts, tags and breadcrumb data are cleaned at every level', () => {
  const loop: Record<string, unknown> = { step: 1 };
  loop.self = loop;
  const event = scrubEvent({
    tags: { route: '/api/candidates/:id', note: 'token=abc123' },
    contexts: { alert: { hours: 7, last: null, detail: 'at /x?q=main+street' }, job: { list: [{ apiKey: 'abc123' }, 'Bearer abc123def456ghi'] } },
    extra: { loop },
    breadcrumbs: [{ category: 'http', data: { status_code: 500, reason: 'postgres://a:hunter2@h/db' } }],
  });
  assert.deepEqual(event.tags, { route: '/api/candidates/:id', note: 'token=[redacted]' });
  assert.deepEqual(event.contexts, { alert: { hours: 7, last: null, detail: 'at /x' }, job: { list: [{ apiKey: '[redacted]' }, 'Bearer [redacted]'] } });
  assert(JSON.stringify(event.extra).includes('[too deep]'));
  assert.deepEqual(event.breadcrumbs, [{ category: 'http', data: { status_code: 500, reason: 'postgres://[redacted]@h/db' } }]);
});

test('scrub: no text makes it slow', () => {
  for (const part of [
    '/', '://', '://a', '@', ':@', '"', "'", 'token="', "token='a", 'token:', 'token', 'token=', 'bearer ', '"Bearer ', 'basic a', 'basic a-', 'a', '1', '\\', ' ', 'eyJ', '-eyJ', 'eyJaaaaaaaaaa.',
    '-----BEGIN ', '-----BEGIN PRIVATE KEY-----', '-----END ', 'apify_api_', 'sk-ant-', 'ghp_', 'api_key: ', 'api_key : 1', '?', '#', '&key', 'key=',
  ]) {
    const text = part.repeat(Math.ceil(100_000 / part.length));
    const started = performance.now();
    scrubText(text);
    const ms = performance.now() - started;
    assert(ms < 500, `${JSON.stringify(part)} took ${Math.round(ms)} ms`);
  }
});
