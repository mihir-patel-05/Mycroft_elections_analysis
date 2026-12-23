import assert from 'node:assert/strict';
import { test } from 'node:test';
import bcrypt from 'bcrypt';
import { hashPassword, passwordMatches, passwordProblem } from './passwords.js';

test('a password matches its own hash and no other', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.equal(await passwordMatches('correct horse battery', hash), true);
  assert.equal(await passwordMatches('correct horse', hash), false);
});

test('with no account, the answer is no after the same work as a real check', async (t) => {
  const compare = t.mock.method(bcrypt, 'compare');
  assert.equal(await passwordMatches('wrong', await hashPassword('some password here')), false);
  assert.equal(await passwordMatches('wrong', null), false);
  // One comparison each, against a hash that costs the same. Timing them would depend on how busy the machine is.
  const costs = compare.mock.calls.map((call) => bcrypt.getRounds(call.arguments[1] as string));
  assert.equal(costs.length, 2);
  assert.equal(costs[0], costs[1]);
});

test('new passwords need 16 characters and at most 72 bytes', () => {
  assert.match(passwordProblem(undefined)!, /at least 16/);
  assert.match(passwordProblem('x'.repeat(15))!, /at least 16/);
  assert.equal(passwordProblem('x'.repeat(16)), null);
  assert.equal(passwordProblem('x'.repeat(72)), null);
  assert.match(passwordProblem('x'.repeat(73))!, /72 bytes/);
  assert.match(passwordProblem('é'.repeat(37))!, /72 bytes/);
});
