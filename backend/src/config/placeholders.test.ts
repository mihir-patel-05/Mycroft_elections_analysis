import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isPlaceholder } from './placeholders.js';

const EXAMPLE = 'replace-with-a-long-random-researcher-secret';
const REAL = '0123456789abcdef0123456789abcdef';

/** Loads a module as a server would, with only these settings. */
function load(file: string, settings: Record<string, string>, code = '') {
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `const m = await import(${JSON.stringify(fileURLToPath(new URL(file, import.meta.url)))}); ${code}`], {
    env: { PATH: process.env.PATH, DATABASE_URL: 'postgresql://unused@localhost/unused', ...settings }, encoding: 'utf8',
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
  });
  return { status: run.status, out: run.stdout + run.stderr };
}

test('only the example values count as placeholders', () => {
  assert.equal(isPlaceholder(EXAMPLE), true);
  assert.equal(isPlaceholder(' Replace-with-anything'), true);
  assert.equal(isPlaceholder(REAL), false);
  assert.equal(isPlaceholder(''), false);
});

test('production starts with a real researcher secret, and refuses the example value, a short one or none', () => {
  assert.equal(load('./env.ts', { NODE_ENV: 'production', RESEARCHER_JWT_SECRET: REAL }).status, 0);
  for (const RESEARCHER_JWT_SECRET of [EXAMPLE, 'short', ' ', ' '.repeat(40), '']) {
    const { status, out } = load('./env.ts', { NODE_ENV: 'production', RESEARCHER_JWT_SECRET });
    assert.notEqual(status, 0);
    assert.match(out, /RESEARCHER_JWT_SECRET must be explicitly set/);
  }
});

test('outside production, the example value or none becomes a random secret, not a known one', () => {
  const secrets = [EXAMPLE, EXAMPLE, ''].map((RESEARCHER_JWT_SECRET) =>
    load('./env.ts', { RESEARCHER_JWT_SECRET }, 'process.stdout.write("secret:" + m.env.RESEARCHER_JWT_SECRET)').out.match(/secret:(.*)/)?.[1] ?? '');
  for (const secret of secrets) assert.match(secret, /^[0-9a-f]{64}$/);
  assert.equal(new Set(secrets).size, 3);
});

test('the example sync key works as no key, and production refuses a short one', () => {
  const ask = 'const res = { status(code) { console.log("status:" + code); return this; }, json() {} }; m.verifySyncAuth({ header: () => process.env.SYNC_API_KEY }, res, () => {});';
  assert.match(load('../middleware/sync-auth.ts', { SYNC_API_KEY: 'replace-with-a-long-random-sync-key' }, ask).out, /status:503/);
  const short = load('../middleware/sync-auth.ts', { NODE_ENV: 'production', RESEARCHER_JWT_SECRET: REAL, SYNC_API_KEY: 'short' }, ask);
  assert.match(short.out, /status:503/);
  assert.equal(short.status, 0);
  assert.match(short.out, /SYNC_API_KEY is shorter than 32/);
  assert.ok(!short.out.includes('"short"'));
});

test('Railway always uses production settings and refuses to sign with short keys', () => {
  for (const settings of [{ RAILWAY_REPLICA_ID: 'test' }, { RAILWAY_DEPLOYMENT_ID: 'test', NODE_ENV: 'development' }]) {
    const { status, out } = load('./env.ts', { ...settings, RESEARCHER_JWT_SECRET: 'short' }, `
      if (m.env.NODE_ENV !== 'production' || m.env.RESEARCHER_JWT_SECRET.length < 32) process.exit(1);
    `);
    assert.equal(status, 0);
    assert.match(out, /random one/);
  }
});
