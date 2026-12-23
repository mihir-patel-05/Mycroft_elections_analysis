import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';

test('the refresh answer names the calls that were held back, and keeps raw errors out', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { refreshAnswer } = await import('./admin-certification.routes.js');
  const answer = (callsHeld: string[], message = 'finals: 2 races read, 1 published, 1 unchanged, 0 failed') => refreshAnswer({ status: 'ok', message, callsHeld }).message;
  assert.equal(answer([]), 'finals: 2 races read, 1 published, 1 unchanged, 0 failed');
  assert.equal(answer(['GA-SEN: winner call for B held back']), 'finals: 2 races read, 1 published, 1 unchanged, 0 failed · calls not taken: GA-SEN: winner call for B held back');
  assert.match(answer(['1', '2', '3', '4', '5', '6', '7']), / · calls not taken: 1; 2; 3; 4; 5; and 2 more$/);
  assert.equal(answer(['held'], 'finals: 1 failed · GA-SEN: Invalid `prisma.contest.findMany()` invocation'), 'finals: 1 failed · calls not taken: held · internal error; the reason is in the API log');
});
