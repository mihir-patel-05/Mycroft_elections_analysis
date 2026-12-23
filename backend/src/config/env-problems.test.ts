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

test('a provider address must be https or wss, except on this machine; blank means the default', () => {
  const read = (settings: Record<string, string>) => spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
    `const { env } = await import(${JSON.stringify(new URL('./env.ts', import.meta.url).href)}); console.log(env.FEC_API_BASE_URL, env.KALSHI_WS_URL);`], {
    env: { PATH: process.env.PATH, DATABASE_URL: 'postgresql://unused@localhost/unused', ...settings }, encoding: 'utf8',
  });
  const refused = read({ FEC_API_BASE_URL: 'http://api.open.fec.gov/v1', KALSHI_WS_URL: 'ws://ws.example.com', GEOCODIO_API_BASE_URL: 'api.geocod.io' });
  assert.notEqual(refused.status, 0);
  for (const name of ['FEC_API_BASE_URL', 'KALSHI_WS_URL', 'GEOCODIO_API_BASE_URL']) assert.match(refused.stderr, new RegExp(`${name}: not a value we accept`));

  const accepted = read({ FEC_API_BASE_URL: '', KALSHI_WS_URL: 'ws://localhost:9000/feed' });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, /https:\/\/api\.open\.fec\.gov\/v1 ws:\/\/localhost:9000\/feed/);
});
