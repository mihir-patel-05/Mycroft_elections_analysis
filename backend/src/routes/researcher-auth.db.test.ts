import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { hashPassword } from '../services/passwords.js';
import { startStaffServer } from './staff-test-server.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
const PASSWORD = 'a fictional researcher password';
const SUFFIX = '@researcher-auth-test.example.com';
const ROOT = '/api/auth/researcher';

describe('researcher sign-in and tokens', { skip: !testDatabaseUrl }, () => {
  let db: PrismaClient;
  let secret: string;
  let api: Awaited<ReturnType<typeof startStaffServer>>;
  let user: { id: string; email: string };
  const login = (password: string, from?: string, email = user.email) => api.send('POST', `${ROOT}/login`, { email, password }, { from });
  const tokenOf = async (response: Response) => ((await response.json()) as { token: string }).token;
  const me = async (token: string) => (await api.send('GET', `${ROOT}/me`, undefined, { headers: { Authorization: `Bearer ${token}` } })).status;
  const clean = () => db.researcherUser.deleteMany({ where: { email: { endsWith: SUFFIX } } });

  before(async () => {
    ({ prisma: db } = await import('../config/database.js'));
    secret = (await import('../config/env.js')).env.RESEARCHER_JWT_SECRET;
    const { default: routes } = await import('./researcher-auth.routes.js');
    api = await startStaffServer({ [ROOT]: routes });
  });
  beforeEach(async () => {
    await clean();
    user = await db.researcherUser.create({ data: { email: `${randomUUID()}${SUFFIX}`, passwordHash: await hashPassword(PASSWORD) } });
  });
  after(async () => {
    await api.close();
    await clean();
    await db.$disconnect();
  });

  test('an address gets 10 wrong passwords in 15 minutes', async () => {
    const statuses = [];
    for (let i = 0; i < 12; i += 1) statuses.push((await login('wrong password', '203.0.113.50', `${randomUUID()}${SUFFIX}`)).status);
    assert.deepEqual(statuses, [...Array(10).fill(401), 429, 429]);
  });

  test('guesses from many addresses make the account wait, whether or not it exists', async () => {
    for (const email of [user.email, `${randomUUID()}${SUFFIX}`]) {
      for (let i = 0; i < 10; i += 1) assert.equal((await login('wrong password', `198.51.100.${i + 20}`, email)).status, 401);
      assert.equal((await login(PASSWORD, '198.51.100.30', email)).status, 429);
    }
  });

  test('an email with a NUL is refused before it is counted', async () => {
    const before = await db.loginThrottle.count();
    assert.equal((await login('wrong password', '192.0.2.83', `${user.email}\x00192.0.2.83`)).status, 400);
    assert.equal(await db.loginThrottle.count(), before);
  });

  test('signing out ends the token on the server, on every device', async () => {
    const [laptop, phone] = [await tokenOf(await login(PASSWORD)), await tokenOf(await login(PASSWORD))];
    assert.equal(await me(laptop), 200);
    const out = await api.send('POST', `${ROOT}/logout`, {}, { headers: { Authorization: `Bearer ${laptop}` } });
    assert.equal(out.status, 200);
    assert.equal(await me(laptop), 401);
    assert.equal(await me(phone), 401);
    assert.equal(await me(await tokenOf(await login(PASSWORD))), 200);
  });

  test('checking a session and signing out each have a limit per address, counted before the token is checked', async () => {
    const headers = { Authorization: `Bearer ${await tokenOf(await login(PASSWORD))}` };
    const statusOf = async (method: string, path: string, from: string, sent: Record<string, string> = {}) => {
      const response = await api.send(method, `${ROOT}${path}`, method === 'POST' ? {} : undefined, { from, headers: sent });
      await response.arrayBuffer();
      return response.status;
    };
    const useUp = async (method: string, path: string, from: string) => {
      const statuses: number[] = [];
      for (let sent = 0; sent < 300; sent += 50) statuses.push(...await Promise.all(Array.from({ length: 50 }, () => statusOf(method, path, from))));
      assert.deepEqual([...new Set(statuses)], [401]);
    };
    await useUp('GET', '/me', '203.0.113.70');
    assert.equal(await statusOf('GET', '/me', '203.0.113.70', headers), 429);
    assert.equal(await statusOf('GET', '/me', '203.0.113.71', headers), 200);
    await useUp('POST', '/logout', '203.0.113.71');
    assert.equal(await statusOf('POST', '/logout', '203.0.113.71', headers), 429);
    // The address that used up its session checks can still sign out.
    assert.equal(await statusOf('POST', '/logout', '203.0.113.70', headers), 200);
    assert.equal(await statusOf('GET', '/me', '203.0.113.71', headers), 401);
  });

  test('a token lasts 24 hours and names its issuer and audience; any other kind is refused', async () => {
    const claims = jwt.decode(await tokenOf(await login(PASSWORD))) as jwt.JwtPayload;
    assert.equal(claims.exp! - claims.iat!, 86_400);
    const payload = { sub: user.id, email: user.email, tv: 0 };
    const names = { issuer: 'mycroft-api', audience: 'mycroft-research' };
    assert.equal(await me(jwt.sign(payload, secret, names)), 200);
    assert.equal(await me(jwt.sign(payload, secret, { ...names, algorithm: 'HS512' })), 401);
    assert.equal(await me(jwt.sign(payload, secret, { ...names, audience: 'something-else' })), 401);
    assert.equal(await me(jwt.sign(payload, secret, { ...names, issuer: 'something-else' })), 401);
    assert.equal(await me(jwt.sign({ sub: user.id, email: user.email }, secret, names)), 401);
  });
});
