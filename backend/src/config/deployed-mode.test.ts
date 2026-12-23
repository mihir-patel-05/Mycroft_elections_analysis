import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deployedMode, PLACEHOLDER_RESEARCHER_SECRET } from './deployed-mode.js';

const REAL = 'a-real-secret-of-at-least-32-characters';
const DEPLOYED = { RAILWAY_DEPLOYMENT_ID: 'test' };

test('a developer\'s machine and a deployment set to production are left alone', () => {
  assert.deepEqual(deployedMode({}, PLACEHOLDER_RESEARCHER_SECRET), { warnings: [] });
  assert.deepEqual(deployedMode({ RAILWAY_ENVIRONMENT_NAME: 'production', NODE_ENV: 'development' }, PLACEHOLDER_RESEARCHER_SECRET), { warnings: [] });
  assert.deepEqual(deployedMode({ ...DEPLOYED, NODE_ENV: 'production' }, REAL), { warnings: [] });
});

test('a deployment without NODE_ENV runs as production, and never on the published secret', () => {
  const { NODE_ENV, RESEARCHER_JWT_SECRET, warnings } = deployedMode(DEPLOYED, PLACEHOLDER_RESEARCHER_SECRET);
  assert.equal(NODE_ENV, 'production');
  assert.match(RESEARCHER_JWT_SECRET!, /^[0-9a-f]{64}$/);
  assert.notEqual(RESEARCHER_JWT_SECRET, deployedMode(DEPLOYED, PLACEHOLDER_RESEARCHER_SECRET).RESEARCHER_JWT_SECRET);
  assert.equal(warnings.length, 2);
  assert(!warnings.join().includes(RESEARCHER_JWT_SECRET!));
});

test('another NODE_ENV on a deployment is kept but warned about, and a real secret is never replaced', () => {
  const mode = deployedMode({ ...DEPLOYED, NODE_ENV: 'development' }, REAL);
  assert.deepEqual([mode.NODE_ENV, mode.RESEARCHER_JWT_SECRET, mode.warnings.length], [undefined, undefined, 1]);
  assert.equal(deployedMode(DEPLOYED, 'too-short').warnings.length, 2);
});
