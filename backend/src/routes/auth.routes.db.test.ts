import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { createGoogleIdTokenVerifier } from '../features/accounts/google-id-token.js';
import { hashSessionToken } from '../features/accounts/accounts.js';
import { testGoogleKeys } from '../features/accounts/test-google-keys.js';
import { AUTH_TEST_SETTINGS, sessionCookieFrom, startAuthServer } from './auth-test-server.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const SUB = 'test-auth-routes-';
const google = testGoogleKeys();
/** A fresh token each time, as Google sends: each works once. */
let issued = 0;
const token = (claims: Record<string, unknown> = {}) => google.token({ sub: `${SUB}1`, jti: `${Date.now()}-${issued += 1}`, ...claims });

describe('signing in, checking and signing out, with a database', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  let api: Awaited<ReturnType<typeof startAuthServer>>;
  const clean = () => db.user.deleteMany({ where: { googleSub: { startsWith: SUB } } });

  before(async () => {
    api = await startAuthServer({ db, verify: createGoogleIdTokenVerifier({ clientId: google.clientId, keys: google.keys }) });
  });
  beforeEach(clean);
  after(async () => {
    await api.close();
    await clean();
    await db.$disconnect();
  });

  test('sign in, then me, then sign out, then me is 401', async () => {
    const signIn = await api.post('/google', { credential: token() });
    assert.equal(signIn.status, 200);
    assert.equal(signIn.headers.get('cache-control'), 'no-store');
    const body = (await signIn.json()) as { user: unknown; expiresAt: string };
    assert.deepEqual(body.user, { email: 'ann.alder@example.com', name: 'Ann Alder' });
    // The token is only in the cookie, never in the body.
    assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'user']);

    const [setCookie] = signIn.headers.getSetCookie();
    assert.match(setCookie, /^mycroft_session=[A-Za-z0-9_-]{43};/);
    for (const attribute of ['Path=/api/auth', 'HttpOnly', 'Secure', 'SameSite=None', 'Partitioned', 'Expires=']) {
      assert.ok(setCookie.includes(attribute), `${attribute} in ${setCookie}`);
    }
    const cookie = sessionCookieFrom(signIn)!;

    const me = await api.get('/me', { Cookie: cookie });
    assert.equal(me.status, 200);
    assert.equal(me.headers.get('cache-control'), 'no-store');
    assert.deepEqual(((await me.json()) as { user: unknown }).user, { email: 'ann.alder@example.com', name: 'Ann Alder' });

    const logout = await api.post('/logout', {}, { Cookie: cookie });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.getSetCookie()[0], /^mycroft_session=;.*Expires=Thu, 01 Jan 1970/);

    const after = await api.get('/me', { Cookie: cookie });
    assert.equal(after.status, 401);
  });

  test('the first sign-in creates the user; the next reuses it by sub and stores no photo or Google token', async () => {
    await api.post('/google', { credential: token() });
    await api.post('/google', { credential: token({ email: 'ann@example.org', name: 'Ann A.' }) });
    const users = await db.user.findMany({ where: { googleSub: { startsWith: SUB } }, include: { sessions: true } });
    assert.equal(users.length, 1);
    assert.equal(users[0].email, 'ann@example.org');
    assert.equal(users[0].sessions.length, 2);
    assert.ok(!JSON.stringify(users).includes('photo.jpg'));
    assert.ok(!JSON.stringify(users).includes(token().split('.')[1]));
  });

  test('a Google token starts one session only, even written with another signature encoding', async () => {
    const credential = token();
    assert.equal((await api.post('/google', { credential })).status, 200);
    const again = await api.post('/google', { credential });
    assert.equal(again.status, 401);
    assert.deepEqual(again.headers.getSetCookie(), []);
    assert.equal((await api.post('/google', { credential: `${credential}==` })).status, 401);
    assert.equal(await db.userSession.count({ where: { user: { googleSub: `${SUB}1` } } }), 1);
  });

  test('signing out everywhere ends every session of this user, and nobody else\'s', async () => {
    const [laptop, phone] = [sessionCookieFrom(await api.post('/google', { credential: token() }))!, sessionCookieFrom(await api.post('/google', { credential: token() }))!];
    const other = sessionCookieFrom(await api.post('/google', { credential: token({ sub: `${SUB}2` }) }))!;
    const out = await api.post('/logout-all', {}, { Cookie: laptop });
    assert.equal(out.status, 204);
    assert.match(out.headers.getSetCookie()[0], /^mycroft_session=;/);
    assert.equal((await api.get('/me', { Cookie: phone })).status, 401);
    assert.equal((await api.get('/me', { Cookie: other })).status, 200);
  });

  test('deleting the account removes the user and their sessions; an ended session can\'t do it', async () => {
    const cookie = sessionCookieFrom(await api.post('/google', { credential: token() }))!;
    const ended = sessionCookieFrom(await api.post('/google', { credential: token() }))!;
    await api.post('/logout', {}, { Cookie: ended });
    assert.equal((await api.delete('/me', { Cookie: ended })).status, 401);
    assert.equal(await db.user.count({ where: { googleSub: `${SUB}1` } }), 1);
    assert.equal((await api.delete('/me', { Cookie: cookie })).status, 204);
    assert.equal(await db.user.count({ where: { googleSub: `${SUB}1` } }), 0);
    assert.equal((await api.get('/me', { Cookie: cookie })).status, 401);
  });

  test('a session that has run out is 401, and its cookie is cleared', async () => {
    const signIn = await api.post('/google', { credential: token() });
    const cookie = sessionCookieFrom(signIn)!;
    await db.userSession.updateMany({
      where: { tokenHash: hashSessionToken(cookie.split('=')[1]) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const me = await api.get('/me', { Cookie: cookie });
    assert.equal(me.status, 401);
    assert.match(me.headers.getSetCookie()[0] ?? '', /^mycroft_session=;/);
  });

  test('a made-up session token is 401', async () => {
    assert.equal((await api.get('/me', { Cookie: 'mycroft_session=made-up' })).status, 401);
  });

  test('with SameSite=Lax on a parent domain, the cookie is not partitioned', async () => {
    const shared = await startAuthServer({
      db,
      verify: createGoogleIdTokenVerifier({ clientId: google.clientId, keys: google.keys }),
      settings: { ...AUTH_TEST_SETTINGS, cookie: { sameSite: 'lax', domain: 'example.org' } },
    });
    try {
      const [setCookie] = (await shared.post('/google', { credential: token() })).headers.getSetCookie();
      assert.ok(setCookie.includes('SameSite=Lax'));
      assert.ok(setCookie.includes('Domain=example.org'));
      assert.ok(!setCookie.includes('Partitioned'));
    } finally {
      await shared.close();
    }
  });
});
