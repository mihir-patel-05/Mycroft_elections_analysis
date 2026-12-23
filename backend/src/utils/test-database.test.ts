import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testDatabase } from './test-database.js';

const read = (value?: string) => testDatabase('TEST_DATABASE_URL', { TEST_DATABASE_URL: value });

test('tests only run against a local database with a test name', () => {
  assert.equal(read(undefined), undefined);
  assert.equal(read(''), undefined);
  for (const url of ['postgresql://postgres:postgres@localhost:5432/ci_main', 'postgresql://u:p@127.0.0.1:55432/review_polls?schema=public', 'postgresql://u:p@[::1]/polls_test']) assert.equal(read(url), url);
  assert.throws(() => read('postgresql://u:secret@db.example.net:5432/ci_main'), (error: Error) => /not on this machine/.test(error.message) && !error.message.includes('secret'));
  assert.throws(() => read('postgresql://u:p@localhost/ci_main?host=db.example.net'), /not on this machine/);
  // A tunnel to a hosted database is local by address, so the name has to say it is a test.
  for (const name of ['railway', 'postgres', 'midterms2026', '']) assert.throws(() => read(`postgresql://u:p@localhost:5432/${name}`), /does not name a test database/);
  assert.throws(() => read('not a url'), /not a database address/);
});
