import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Response } from 'express';
import { answerIfBusy, failWithReference, safeJobError } from './error-answers.js';
import { TooBusyError } from './load-cache.js';

test('a failure answers a fixed sentence and a reference, and the log has the reason beside it', (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const sent: { status?: number; body?: { error: string; reference: string } } = {};
  const res = { status(code: number) { sent.status = code; return this; }, json(body: { error: string; reference: string }) { sent.body = body; } };
  failWithReference(res as unknown as Response, 'Failed to get stats', new Error("Can't reach database server at `db.internal:5432`"));
  assert.equal(sent.status, 500);
  assert.deepEqual(Object.keys(sent.body!), ['error', 'reference']);
  assert.equal(sent.body!.error, 'Failed to get stats');
  const line = logged.mock.calls[0].arguments.join(' ');
  assert.ok(line.includes(sent.body!.reference) && line.includes('db.internal:5432'));
});

test('the log of a failure leaves out secrets and what a query was given', (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const res = { status() { return this; }, json() {} } as unknown as Response;
  failWithReference(res, 'Failed to sync', new Error('GET /x?api_key=made-up-key failed'));
  const invalid = Object.assign(new Error('\nInvalid `db.candidate.findMany()` invocation:\n\n{ where: { name: "Visitor Search" } }\n\nArgument `mode`: Invalid value provided.'), { name: 'PrismaClientValidationError' });
  failWithReference(res, 'Failed to search', invalid);
  const [sync, search] = logged.mock.calls.map((call) => call.arguments.join(' '));
  assert.match(sync, /api_key=\[redacted\] failed/);
  assert.match(search, /Argument `mode`: Invalid value provided/);
  assert(!search.includes('Visitor Search'));
});

test('a refusal because too many reads wait is a 503 that says when to try again', () => {
  const sent: Record<string, unknown> = {};
  const res = {
    set(name: string, value: string) { sent[name] = value; return this; },
    status(code: number) { sent.status = code; return this; },
    json() {},
  } as unknown as Response;
  assert.equal(answerIfBusy(res, new Error('database down')), false);
  assert.deepEqual(sent, {});
  assert.equal(answerIfBusy(res, new TooBusyError()), true);
  assert.deepEqual(sent, { 'Retry-After': '10', status: 503 });
});

test('stored job errors are shown when plain and replaced when they name internals', () => {
  for (const plain of ['Automatically failed after the sync lease expired.', 'OpenFEC rate limit reached', 'PA-07: civicAPI answered HTTP 500']) {
    assert.equal(safeJobError(plain), plain);
  }
  for (const internal of [
    "Can't reach database server at `db.internal:5432`",
    '\nInvalid `db.contest.findMany()` invocation:\n\nUnique constraint failed on the fields: (`key`)',
    'connect ECONNREFUSED 10.0.0.5', 'fetch failed: https://example.com/v1?api_key=abc', 'Cannot find module /app/dist/x.js',
  ]) assert.equal(safeJobError(internal), 'internal error; the reason is in the API log');
  assert.equal(safeJobError(null), null);
});
