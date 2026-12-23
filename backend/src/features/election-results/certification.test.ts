import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarDate, httpUrl } from './certification.js';

test('a source link is https and opens the site it seems to name', () => {
  assert.equal(httpUrl(' https://sos.ga.gov/results?year=2026 '), 'https://sos.ga.gov/results?year=2026');
  for (const link of ['http://sos.ga.gov/', 'javascript:alert(1)', 'https://sos.ga.gov@example.com/', 'https://user:pass@example.com/', 'sos.ga.gov']) assert.throws(() => httpUrl(link), /The source must/, link);
});

test('a date is a day that exists, never rolled over to the next month', () => {
  assert.equal(calendarDate('2026-11-30').toISOString(), '2026-11-30T17:00:00.000Z');
  for (const day of ['2026-11-31', '2026-02-29', '2026-13-01', 'Nov 30, 2026', '2026-11-30T00:00:00Z', '']) assert.throws(() => calendarDate(day), /YYYY-MM-DD/, day);
});
