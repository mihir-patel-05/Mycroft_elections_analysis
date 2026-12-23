import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarDate, httpUrl } from './certification.js';

test('a source link is https and opens the site it seems to name', () => {
  assert.equal(httpUrl(' https://sos.ga.gov/results?year=2026 '), 'https://sos.ga.gov/results?year=2026');
  for (const link of ['http://sos.ga.gov/', 'javascript:alert(1)', 'https://sos.ga.gov@example.com/', 'https://user:pass@example.com/', 'sos.ga.gov']) assert.throws(() => httpUrl(link), /The source must/, link);
});
