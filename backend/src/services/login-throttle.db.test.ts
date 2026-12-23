import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { claimLoginAttempt, clearLoginFailures } from './login-throttle.service.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const HOME = '192.0.2.1';
const START = Date.now();
const at = (seconds: number) => new Date(START + seconds * 1000);

describe('waiting after repeated wrong passwords', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  let name: string;
  const keys: string[] = [];
  beforeEach(() => {
    name = `test-${randomUUID()}`;
    for (const area of ['admin', 'researcher']) keys.push(createHash('sha256').update(`${area}:${name}`).digest('hex'));
  });
  after(async () => {
    await db.loginThrottle.deleteMany({ where: { key: { in: keys } } });
    await db.$disconnect();
  });
  const claim = (seconds: number, address = `198.51.100.${seconds % 250}`) => claimLoginAttempt(db, 'admin', name, address, at(seconds));

  test('guesses from different addresses share one count, and the wait doubles up to 5 minutes', async () => {
    for (let i = 0; i < 5; i += 1) assert.deepEqual(await claim(i), { allowed: true, failures: i + 1 });
    assert.deepEqual(await claim(5), { allowed: false, retryAfterSeconds: 4 });
    let now = 9;
    for (const wait of [10, 20, 40, 80, 160, 300, 300, 300]) {
      assert.equal((await claim(now)).allowed, true);
      assert.deepEqual(await claim(now), { allowed: false, retryAfterSeconds: wait });
      now += wait;
    }
  });

  test('refused attempts do not make the wait longer', async () => {
    for (let i = 0; i < 5; i += 1) await claim(0);
    for (let i = 0; i < 20; i += 1) assert.equal((await claim(2)).allowed, false);
    assert.equal((await claim(5)).allowed, true);
  });

  test('the address of the last good sign-in never waits, and others still do', async () => {
    await clearLoginFailures(db, 'admin', name, HOME, at(0));
    for (let i = 0; i < 5; i += 1) await claim(1);
    assert.equal((await claim(2)).allowed, false);
    assert.equal((await claim(2, HOME)).allowed, true);
  });

  test('a good sign-in and an hour without attempts both start the count again', async () => {
    for (let i = 0; i < 5; i += 1) await claim(0);
    await clearLoginFailures(db, 'admin', name, undefined, at(1));
    assert.deepEqual(await claim(2), { allowed: true, failures: 1 });
    for (let i = 0; i < 4; i += 1) await claim(3);
    assert.deepEqual(await claim(3 + 3601), { allowed: true, failures: 1 });
  });

  test('guesses sent at the same moment can not pass the limit together', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => claim(0)));
    assert.equal(results.filter((result) => result.allowed).length, 5);
  });

  test('admin and researcher names are counted apart, and only a hash is stored', async () => {
    await claim(0);
    assert.deepEqual(await claimLoginAttempt(db, 'researcher', name, HOME, at(0)), { allowed: true, failures: 1 });
    assert.equal(await db.loginThrottle.count({ where: { key: { in: keys.slice(-2) } } }), 2);
    assert.equal(await db.loginThrottle.count({ where: { key: { contains: name } } }), 0);
  });
});
