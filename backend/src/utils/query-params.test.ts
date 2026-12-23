import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidatesQuery, cycleQuery, electionsQuery, pagedCycleQuery, queryProblem } from './query-params.js';

test('a cycle is an even year, or left out', () => {
  assert.deepEqual(cycleQuery.parse({ cycle: '2026' }), { cycle: 2026 });
  assert.equal(cycleQuery.parse({}).cycle, undefined);
  assert.equal(cycleQuery.parse({ cycle: '' }).cycle, undefined);
  for (const cycle of ['abc', '0', '2025', '2026abc', '-2026', '99999999', '1e4', ['2026', '2024'], { not: '2026' }]) {
    const parsed = cycleQuery.safeParse({ cycle });
    assert.equal(parsed.success, false, JSON.stringify(cycle));
    assert.match(queryProblem(parsed.error!), /^cycle must be an even year/);
  }
});

test('a page has a limit, and a large page size is left for normalizePagination to lower', () => {
  assert.deepEqual(pagedCycleQuery.parse({ page: '2', perPage: '100000' }), { page: 2, perPage: 100_000 });
  for (const query of [{ page: '0' }, { page: '10001' }, { page: '99999999999999999999' }, { page: 'two' }, { page: '1.5' }, { perPage: '-1' }, { page: ['1', '2'] }]) {
    assert.equal(pagedCycleQuery.safeParse(query).success, false, JSON.stringify(query));
  }
});

test('candidate and election filters take plain text only', () => {
  assert.deepEqual(candidatesQuery.parse({ search: '  Smith ', state: 'pa', office: 'HOUSE', party: '', includeFunds: 'true' }), {
    search: 'Smith', state: 'PA', office: 'HOUSE', party: undefined, includeFunds: true, hasFinancialData: false,
  });
  assert.equal(candidatesQuery.parse({ search: 'x'.repeat(200) }).search?.length, 80);
  for (const query of [{ state: { not: 'PA' } }, { party: { contains: 'D' } }, { search: { startsWith: 'A' } }, { state: ['PA', 'NJ'] }, { state: 'Penn' }, { party: 'a\0b' }]) {
    assert.equal(candidatesQuery.safeParse(query).success, false, JSON.stringify(query));
  }
  assert.equal(electionsQuery.parse({ state: 'pa', district: '07', officeType: 'house' }).state, 'PA');
  for (const query of [{ district: { not: '07' } }, { officeType: ['HOUSE'] }, { state: { not: 'PA' } }]) {
    assert.equal(electionsQuery.safeParse(query).success, false, JSON.stringify(query));
  }
});
