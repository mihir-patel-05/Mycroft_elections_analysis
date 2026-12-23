import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generalElectionDay, parseCalendarDate } from './calendar-date.js';

test('the general election is the Tuesday after the first Monday in November', () => {
  assert.deepEqual([2022, 2024, 2026, 2028, 2032, 2033].map(generalElectionDay),
    ['2022-11-08', '2024-11-05', '2026-11-03', '2028-11-07', '2032-11-02', '2033-11-08']);
});

test('a day that does not exist is refused, not moved to the next month', () => {
  assert.equal(parseCalendarDate('2028-02-29').toISOString(), '2028-02-29T12:00:00.000Z');
  for (const day of ['2026-02-29', '2026-02-31', '2026-11-31', '2026-13-01']) assert.throws(() => parseCalendarDate(day), /Invalid calendar date/);
});
