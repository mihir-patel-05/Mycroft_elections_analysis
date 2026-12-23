import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LoadCache, TooBusyError } from './load-cache.js';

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

test('a load that never ends gives up its turn after 30 seconds', { timeout: 5_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cache = new LoadCache<string>({ ttlMs: 1000, maxConcurrent: 2 });
  let release = (_answer: string) => {};
  void cache.get('stuck', () => new Promise(() => {}));
  const slow = cache.get('slow', () => new Promise((resolve) => { release = resolve; }));
  let running = 0;
  let most = 0;
  const load = async () => { most = Math.max(most, ++running); await tick(); running--; return 'ok'; };
  const waiting = ['a', 'b', 'c', 'd'].map((key) => cache.get(key, load));
  t.mock.timers.tick(29_999);
  await tick();
  assert.equal(most, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(await Promise.all(waiting), ['ok', 'ok', 'ok', 'ok']);
  // The slow one gave its turn up already, so its end frees no second one.
  release('late');
  assert.equal(await slow, 'late');
  most = 0;
  await Promise.all(['e', 'f', 'g', 'h'].map((key) => cache.get(key, load)));
  assert.equal(most, 2);
});

test('a load past the waiting limit is refused, and kept answers are not', async () => {
  const cache = new LoadCache<string>({ ttlMs: 1000, maxConcurrent: 1, maxWaiting: 2 });
  assert.equal(await cache.get('kept', async () => 'kept'), 'kept');
  let release = (_answer: string) => {};
  const first = cache.get('first', () => new Promise((resolve) => { release = resolve; }));
  const waiting = [cache.get('a', async () => 'a'), cache.get('b', async () => 'b')];
  await assert.rejects(cache.get('c', async () => 'c'), TooBusyError);
  assert.equal(await cache.get('kept', async () => 'new'), 'kept');
  assert.equal(cache.get('a', async () => 'new'), waiting[0], 'joining a load that waits takes no place');
  assert.deepEqual([cache.has('kept'), cache.has('a'), cache.has('c')], [true, true, false]);
  release('first');
  assert.deepEqual(await Promise.all([first, ...waiting]), ['first', 'a', 'b']);
  assert.equal(await cache.get('c', async () => 'c'), 'c', 'a refusal is not kept');
});

test('visitors who wait take turns, and each may have only so many waiting', async () => {
  const cache = new LoadCache<string>({ ttlMs: 1000, maxConcurrent: 2, maxWaitingPerVisitor: 3 });
  const order: string[] = [];
  const ask = (key: string, visitor: string) => cache.get(key, async () => { await tick(); order.push(key); return key; }, visitor);
  const busy = ['x1', 'x2', 'x3', 'x4', 'x5'].map((key) => ask(key, 'x'));
  await assert.rejects(ask('x6', 'x'), TooBusyError);
  await Promise.all([...busy, ask('y1', 'y')]);
  assert(order.indexOf('y1') < order.indexOf('x4'), order.join());
  assert.equal(order.length, 6);
});

test('a visitor who joins a load that waits brings it forward', async () => {
  const cache = new LoadCache<string>({ ttlMs: 1000, maxConcurrent: 2, maxWaitingPerVisitor: 3 });
  const order: string[] = [];
  const ask = (key: string, visitor: string) => cache.get(key, async () => { order.push(key); await tick(); return key; }, visitor);
  const busy = ['x1', 'x2', 'x3', 'x4', 'x5'].map((key) => ask(key, 'x'));
  const joined = ask('x5', 'y');
  assert.equal(joined, busy[4]);
  const own = ['y1', 'y2', 'y3'].map((key) => ask(key, 'y'));
  await Promise.all([...busy, ...own]);
  assert.equal(order[2], 'x5', order.join());
  assert.equal(order.length, 8, 'joining takes none of the places a visitor may have waiting');
});

test('joining a load that already runs does not use up a visitor\'s turn', async () => {
  const cache = new LoadCache<string>({ ttlMs: 1000, maxConcurrent: 2 });
  const order: string[] = [];
  const ask = (key: string, visitor: string) => cache.get(key, async () => { order.push(key); await tick(); return key; }, visitor);
  const busy = ['x1', 'x2', 'x3', 'x4'].map((key) => ask(key, 'x'));
  // The second of the two that run, so it still runs when the first turn comes free.
  void ask('x2', 'y');
  await Promise.all([...busy, ask('y1', 'y')]);
  assert.equal(order[2], 'y1', order.join());
});
