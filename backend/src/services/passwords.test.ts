import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, passwordMatches, passwordProblem } from './passwords.js';

test('a password matches its own hash and no other', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.equal(await passwordMatches('correct horse battery', hash), true);
  assert.equal(await passwordMatches('correct horse', hash), false);
});

test('with no account, the answer is no after the same work as a real check', async () => {
  const time = async (work: () => Promise<unknown>) => { const start = process.hrtime.bigint(); await work(); return Number(process.hrtime.bigint() - start) / 1e6; };
  await passwordMatches('warm up', null);
  const hash = await hashPassword('some password here');
  const real = await time(() => passwordMatches('wrong', hash));
  const missing = await time(() => passwordMatches('wrong', null));
  assert.equal(await passwordMatches('wrong', null), false);
  assert.ok(missing > real / 4, `no account took ${missing} ms, a wrong password ${real} ms`);
});

test('new passwords need 16 characters and at most 72 bytes', () => {
  assert.match(passwordProblem(undefined)!, /at least 16/);
  assert.match(passwordProblem('x'.repeat(15))!, /at least 16/);
  assert.equal(passwordProblem('x'.repeat(16)), null);
  assert.equal(passwordProblem('x'.repeat(72)), null);
  assert.match(passwordProblem('x'.repeat(73))!, /72 bytes/);
  assert.match(passwordProblem('é'.repeat(37))!, /72 bytes/);
});
