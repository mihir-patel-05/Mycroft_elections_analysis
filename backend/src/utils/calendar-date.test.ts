import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generalElectionDay } from './calendar-date.js';

test('the general election is the Tuesday after the first Monday in November', () => {
  assert.deepEqual([2022, 2024, 2026, 2028, 2032, 2033].map(generalElectionDay),
    ['2022-11-08', '2024-11-05', '2026-11-03', '2028-11-07', '2032-11-02', '2033-11-08']);
});
