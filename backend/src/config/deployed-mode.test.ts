import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deployedMode } from './deployed-mode.js';

const REAL = 'a-real-secret-of-at-least-32-characters';
const PUBLISHED = 'dev-researcher-secret-change-me';
const DEPLOYED = { RAILWAY_DEPLOYMENT_ID: 'test' };

test('a developer\'s machine and a deployment set to production are left alone', () => {
  assert.deepEqual(deployedMode({}, ''), { warnings: [] });
  assert.deepEqual(deployedMode({ RAILWAY_ENVIRONMENT_NAME: 'production', NODE_ENV: 'development' }, ''), { warnings: [] });
  assert.deepEqual(deployedMode({ ...DEPLOYED, NODE_ENV: 'production' }, REAL), { warnings: [] });
});

test('a deployment without NODE_ENV runs as production and warns about a missing or published secret', () => {
  for (const secret of ['', PUBLISHED, 'replace-with-a-long-secret']) {
    const { NODE_ENV, warnings } = deployedMode(DEPLOYED, secret);
    assert.equal(NODE_ENV, 'production');
    assert.equal(warnings.length, 2);
    assert.match(warnings[1], /random one/);
  }
});

test('another NODE_ENV on a deployment is kept but warned about, and a short secret is named', () => {
  const mode = deployedMode({ ...DEPLOYED, NODE_ENV: 'development' }, REAL);
  assert.deepEqual([mode.NODE_ENV, mode.warnings.length], [undefined, 1]);
  assert.equal(deployedMode(DEPLOYED, 'too-short').warnings.length, 2);
});
