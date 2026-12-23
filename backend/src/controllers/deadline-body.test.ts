import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
const { deadlineBody } = await import('./deadline.controller.js');

const good = { title: ' Registration closes ', date: '2028-10-10', type: 'registration', states: ['PA', 'DC'], description: 'By post or online', urgent: false, isActive: true };
const ok = (change: Record<string, unknown>) => deadlineBody.safeParse({ ...good, ...change }).success;

test('what the dashboard sends is accepted, on create and on update', () => {
  assert.equal(deadlineBody.parse(good).title, 'Registration closes');
  assert.equal(ok({ states: ['ALL'], description: undefined, urgent: undefined }), true);
  assert.deepEqual(deadlineBody.partial().parse({ isActive: false }), { isActive: false });
});

test('days that do not exist, or are far from any election here, are refused', () => {
  for (const date of ['2026-02-31', '2026-02-29', '1026-11-03', '2062-11-03', '2028-10-10T00:00:00Z', 'soon', 20281010, null]) {
    assert.equal(ok({ date }), false, String(date));
  }
  assert.equal(ok({ date: '2028-02-29' }), true);
});

test('wrong types, unknown states, long text and extra fields are refused', () => {
  for (const change of [
    { title: '' }, { title: 'x'.repeat(201) }, { title: { a: 1 } }, { title: 'a\0b' }, { description: 'x'.repeat(2001) }, { type: 'party' },
    { states: [] }, { states: 'PA' }, { states: ['ZZ'] }, { states: ['pa'] }, { urgent: 'false' }, { isActive: 1 }, { id: 'x' },
  ]) assert.equal(ok(change), false, JSON.stringify(change).slice(0, 60));
});
