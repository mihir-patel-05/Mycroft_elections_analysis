import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LoadCache } from './load-cache.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('everyone who asks while a load runs shares it, and the answer is kept until it expires', async () => {
  let now = 0;
  let loads = 0;
  const cache = new LoadCache<number>({ ttlMs: 100, now: () => now });
  const load = async () => { await tick(); return ++loads; };
  assert.deepEqual(await Promise.all([cache.get('a', load), cache.get('a', load), cache.get('a', load)]), [1, 1, 1]);
  now = 99;
  assert.equal(await cache.get('a', load), 1);
  now = 100;
  assert.deepEqual(await Promise.all([cache.get('a', load), cache.get('a', load)]), [2, 2]);
  assert.equal(await cache.get('b', load), 3);
  cache.clear();
  assert.equal(await cache.get('a', load), 4);
});

test('a failed load is not kept', async () => {
  const cache = new LoadCache<string>({ ttlMs: 1000 });
  await assert.rejects(cache.get('a', async () => { throw new Error('database down'); }), /database down/);
  assert.equal(await cache.get('a', async () => 'ok'), 'ok');
});

test('the oldest answer goes when there are too many', async () => {
  let loads = 0;
  const cache = new LoadCache<number>({ ttlMs: 1000, maxKeys: 2 });
  const load = async () => ++loads;
  for (const key of ['a', 'b', 'c']) await cache.get(key, load);
  assert.equal(await cache.get('c', load), 3);
  assert.equal(await cache.get('a', load), 4);
});

test('only so many loads run at once, and a failure still gives its place back', async () => {
  let running = 0;
  let most = 0;
  const cache = new LoadCache<number>({ ttlMs: 1000, maxConcurrent: 2 });
  const answers = await Promise.allSettled(Array.from({ length: 9 }, (_, index) => cache.get(String(index), async () => {
    most = Math.max(most, ++running);
    await tick();
    running--;
    if (index % 3 === 0) throw new Error('failed');
    return index;
  })));
  assert.equal(most, 2);
  assert.deepEqual(answers.map((answer) => answer.status === 'fulfilled'), [false, true, true, false, true, true, false, true, true]);
  assert.equal(await cache.get('later', async () => 7), 7);
});
