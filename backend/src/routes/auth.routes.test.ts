import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { AccountsDb } from '../features/accounts/accounts.js';
import { GoogleTokenError } from '../features/accounts/google-id-token.js';
import { testGoogleKeys } from '../features/accounts/test-google-keys.js';
import { createGoogleIdTokenVerifier } from '../features/accounts/google-id-token.js';
import { AUTH_TEST_SETTINGS, startAuthServer } from './auth-test-server.js';

/** Any database call fails the test: these cases must all be answered before the database is touched. */
const noDatabase = new Proxy({}, {
  get: (_target, table) => new Proxy({}, { get: (_t, method) => () => { throw new Error(`database touched: ${String(table)}.${String(method)}`); } }),
}) as AccountsDb;

const google = testGoogleKeys();
const verify = createGoogleIdTokenVerifier({ clientId: google.clientId, keys: google.keys });

describe('/api/auth while switched off (the default)', () => {
  const servers: Array<Awaited<ReturnType<typeof startAuthServer>>> = [];
  after(() => Promise.all(servers.map((server) => server.close())));

  for (const [label, settings] of [
    ['ACCOUNTS_ENABLED unset', { ...AUTH_TEST_SETTINGS, enabled: false }],
    ['GOOGLE_CLIENT_ID unset', { ...AUTH_TEST_SETTINGS, googleClientId: undefined }],
  ] as const) {
    test(`${label}: every route answers 503, no-store, and writes nothing`, async () => {
      const api = await startAuthServer({ db: noDatabase, settings });
      servers.push(api);
      for (const response of [
        await api.post('/google', { credential: google.token() }),
        await api.get('/me', { Cookie: 'mycroft_session=abc' }),
        await api.post('/logout', {}),
        await api.post('/logout-all', {}),
        await api.delete('/me'),
      ]) {
        assert.equal(response.status, 503);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), { error: 'Sign-in is not configured' });
        assert.deepEqual(response.headers.getSetCookie(), []);
      }
    });
  }
});

describe('/api/auth answers that need no database', () => {
  let api: Awaited<ReturnType<typeof startAuthServer>>;
  before(async () => { api = await startAuthServer({ db: noDatabase, verify }); });
  after(() => api.close());

  test('a refused Google token is 401, says nothing about why, and sets no cookie', async () => {
    for (const token of [google.token({ aud: 'other-app' }), google.token({ email_verified: false }), testGoogleKeys().token()]) {
      const response = await api.post('/google', { credential: token });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), { error: "Google couldn't confirm this account." });
      assert.deepEqual(response.headers.getSetCookie(), []);
    }
  });

  test('a body without a credential is 400', async () => {
    assert.equal((await api.post('/google', {})).status, 400);
    assert.equal((await api.post('/google', { credential: 42 })).status, 400);
  });

  test('sign-in and sign-out accept only JSON (no form posts from other sites)', async () => {
    for (const path of ['/google', '/logout', '/logout-all']) {
      const response = await fetch(`${api.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'credential=x' });
      assert.equal(response.status, 415, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  });

  test('without a session cookie, me is 401 and logout is 204', async () => {
    const me = await api.get('/me');
    assert.equal(me.status, 401);
    assert.equal(me.headers.get('cache-control'), 'no-store');
    assert.deepEqual(me.headers.getSetCookie(), []);
    const logout = await api.post('/logout', {});
    assert.equal(logout.status, 204);
    assert.equal((await api.post('/logout-all', {})).status, 401);
    assert.equal((await api.delete('/me')).status, 401);
  });

  test("when Google's keys can't be fetched, sign-in is 503, not 401", async () => {
    const offline = await startAuthServer({
      db: noDatabase,
      verify: async () => { throw new GoogleTokenError('unavailable'); },
    });
    try {
      const response = await offline.post('/google', { credential: google.token() });
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    } finally {
      await offline.close();
    }
  });

  test('sign-in is limited per IP: after the limit, 429', async () => {
    const limited = await startAuthServer({ db: noDatabase, verify, settings: { ...AUTH_TEST_SETTINGS, rateLimitMax: 3 } });
    try {
      const statuses = [];
      for (let i = 0; i < 5; i += 1) statuses.push((await limited.post('/google', { credential: 'not-a-token' })).status);
      assert.deepEqual(statuses, [401, 401, 401, 429, 429]);
      // me and logout aren't counted.
      assert.equal((await limited.get('/me')).status, 401);
    } finally {
      await limited.close();
    }
  });
});
