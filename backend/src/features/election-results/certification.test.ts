import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarDate, httpUrl, parseCounts, parseDeadlines } from './certification.js';
import { cpuMs } from '../../utils/test-speed.js';

test('a source link is https and opens the site it seems to name', () => {
  assert.equal(httpUrl(' https://sos.ga.gov/results?year=2026 '), 'https://sos.ga.gov/results?year=2026');
  for (const link of ['http://sos.ga.gov/', 'javascript:alert(1)', 'https://sos.ga.gov@example.com/', 'https://user:pass@example.com/', 'sos.ga.gov']) assert.throws(() => httpUrl(link), /The source must/, link);
});

test('a date is a day that exists, never rolled over to the next month', () => {
  assert.equal(calendarDate('2026-11-30').toISOString(), '2026-11-30T17:00:00.000Z');
  for (const day of ['2026-11-31', '2026-02-29', '2026-13-01', 'Nov 30, 2026', '2026-11-30T00:00:00Z', '']) assert.throws(() => calendarDate(day), /YYYY-MM-DD/, day);
});

test('a pasted line too long to be a count is reported, not matched, and the others are still read', () => {
  const races = [{ race: 'GA-SEN', candidates: [{ candidacyId: 'a', name: 'Ann Lee', party: null, votes: 0 }] }];
  let parsed!: ReturnType<typeof parseCounts>;
  assert(cpuMs(() => { parsed = parseCounts(`GA-SEN Ann Lee 1,234\nGA-SEN ${' '.repeat(49_000)}x`, races); }) < 500);
  assert.deepEqual(parsed.counts, [{ race: 'GA-SEN', totalVotes: null, votes: [{ candidacyId: 'a', votes: 1_234 }] }]);
  assert.equal(parsed.problems.length, 1);
  assert.match(parsed.problems[0], /too long/);
  assert(parsed.problems[0].length < 200);
  assert.throws(() => parseDeadlines(`GA, 2026-12-01, https://sos.ga.gov/ ${' '.repeat(3_000)}note`), /Line 1/);
});
