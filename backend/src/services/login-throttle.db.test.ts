import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { claimLoginAttempt, clearLoginFailures } from './login-throttle.service.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const PLACES = ['192.0.2.1', '192.0.2.2', '192.0.2.3'];
const HOME = PLACES[0];
const NEW = '192.0.2.99';
const START = Date.now();
const at = (seconds: number) => new Date(START + seconds * 1000);

describe('waiting after repeated wrong passwords', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  let name: string;
  const keys: string[] = [];
  beforeEach(() => {
    name = `test-${randomUUID()}`;
    for (const row of [...[...PLACES, NEW].map((place) => `admin:${name}\0${place}`), `admin:${name}`, `researcher:${name}`]) {
      keys.push(createHash('sha256').update(row).digest('hex'));
    }
  });
  after(async () => {
    await db.loginThrottle.deleteMany({ where: { key: { in: keys } } });
    await db.$disconnect();
  });
  const claim = (seconds: number, address: string) => claimLoginAttempt(db, 'admin', name, address, at(seconds));
  const signIn = (seconds: number, address?: string) => clearLoginFailures(db, 'admin', name, address, at(seconds));
  /** One guess from each of ten addresses, which is when the wait starts. */
  const spread = async (seconds: number) => {
    for (let i = 0; i < 10; i += 1) assert.deepEqual(await claim(seconds, `198.51.100.${i}`), { allowed: true, failures: i + 1 });
  };

  test('guesses from many addresses share one count, and the wait doubles up to 5 minutes', async () => {
    await spread(0);
    assert.deepEqual(await claim(1, NEW), { allowed: false, retryAfterSeconds: 4 });
    let now = 5;
    for (const wait of [10, 20, 40, 80, 160, 300, 300, 300]) {
      assert.equal((await claim(now, `203.0.113.${now % 250}`)).allowed, true);
      assert.deepEqual(await claim(now, NEW), { allowed: false, retryAfterSeconds: wait });
      now += wait;
    }
  });

  test('any number of guesses from a few addresses never makes another address wait', async () => {
    // Nine addresses, each as often as the routes let it, for six hours.
    for (let minute = 0; minute < 360; minute += 15) {
      await Promise.all(Array.from({ length: 90 }, (_, i) => claim(minute * 60, `198.51.100.${i % 9}`)));
    }
    assert.equal((await claim(345 * 60, NEW)).allowed, true);
  });

  test('one address can not keep up a wait that many addresses started', async () => {
    await spread(0);
    for (let seconds = 5; seconds < 2 * 3600; seconds += 20) {
      await claim(seconds, '198.51.100.1');
      if (seconds > 3600 + 300) assert.equal((await claim(seconds, NEW)).allowed, true, `refused after ${seconds} s`);
    }
  });

  test('refused attempts do not make the wait longer', async () => {
    await spread(0);
    for (let i = 0; i < 20; i += 1) assert.equal((await claim(2, NEW)).allowed, false);
    assert.equal((await claim(5, NEW)).allowed, true);
  });

  test('every address of an earlier good sign-in never waits, and others still do', async () => {
    for (const place of PLACES) await signIn(0, place);
    await spread(1);
    assert.equal((await claim(2, NEW)).allowed, false);
    for (const place of PLACES) assert.equal((await claim(2, place)).allowed, true);
  });

  test('a wrong password for a made-up name never makes an address a known one', async () => {
    await claimLoginAttempt(db, 'admin', `${name}\0${NEW}`, NEW, at(0));
    await spread(1);
    assert.equal((await claim(2, NEW)).allowed, false);
  });

  test('after a password reset there is no wait anywhere for 15 minutes', async () => {
    await spread(0);
    await signIn(1);
    await spread(2);
    assert.equal((await claim(3, NEW)).allowed, true);
    assert.equal((await claim(899, NEW)).allowed, true);
    assert.equal((await claim(902, NEW)).allowed, false);
  });

  test('a good sign-in and an hour without attempts both start the count again', async () => {
    await spread(0);
    await signIn(1, HOME);
    await spread(2);
    assert.deepEqual(await claim(2 + 3601, NEW), { allowed: true, failures: 1 });
  });

  test('guesses sent at the same moment can not pass the limit together', async () => {
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => claim(0, `198.51.100.${i}`)));
    assert.equal(results.filter((result) => result.allowed).length, 10);
  });

  test('admin and researcher names are counted apart, and only a hash is stored', async () => {
    await claim(0, HOME);
    assert.deepEqual(await claimLoginAttempt(db, 'researcher', name, HOME, at(0)), { allowed: true, failures: 1 });
    assert.equal(await db.loginThrottle.count({ where: { key: { in: keys.slice(-2) } } }), 2);
    assert.equal(await db.loginThrottle.count({ where: { key: { contains: name } } }), 0);
  });
});
