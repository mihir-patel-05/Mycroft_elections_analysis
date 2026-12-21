import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { settingProblems } from './env-problems.js';

test('names each refused setting, in order, and says whether it is missing', () => {
  assert.deepEqual(
    settingProblems(['DATABASE_URL', 'PORT', 'POLLS_ENABLED'], new Set(['POLLS_ENABLED', 'DATABASE_URL']), (name) => name === 'POLLS_ENABLED'),
    ['DATABASE_URL: missing', 'POLLS_ENABLED: not a value we accept'],
  );
});

test('a server with a secret in the wrong setting stops, and never prints the secret', () => {
  const secret = 'made-up-secret-123';
  const run = spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./env.ts', import.meta.url))], {
    env: { PATH: process.env.PATH, DATABASE_URL: 'postgresql://unused@localhost/unused', POLLS_ENABLED: secret }, encoding: 'utf8',
  });
  const printed = run.stdout + run.stderr;
  assert.notEqual(run.status, 0);
  assert.match(printed, /POLLS_ENABLED: not a value we accept/);
  assert.ok(!printed.includes(secret));
});
