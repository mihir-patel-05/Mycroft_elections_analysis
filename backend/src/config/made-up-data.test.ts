import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refusedMadeUpData } from './made-up-data.js';

const settings = { NODE_ENV: 'production', ALLOW_MADE_UP_RESULTS: 'false', RESULTS_PROVIDER_MOCK_ENABLED: 'true', CIVICAPI_ACCEPT_TEST_DATA: 'true' } as const;

test('made-up results are off in production unless they are asked for by name', () => {
  assert.deepEqual(refusedMadeUpData(settings), ['RESULTS_PROVIDER_MOCK_ENABLED', 'CIVICAPI_ACCEPT_TEST_DATA']);
  assert.deepEqual(refusedMadeUpData({ ...settings, RESULTS_PROVIDER_MOCK_ENABLED: 'false' }), ['CIVICAPI_ACCEPT_TEST_DATA']);
  assert.deepEqual(refusedMadeUpData({ ...settings, ALLOW_MADE_UP_RESULTS: 'true' }), []);
  assert.deepEqual(refusedMadeUpData({ ...settings, NODE_ENV: 'development' }), []);
});
