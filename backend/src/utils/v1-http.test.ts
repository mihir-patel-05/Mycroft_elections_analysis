import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { format } from 'node:util';
import express, { type Request, type Response } from 'express';
import { AnswerStore, CACHE_POLICIES, cache, cacheDefaults, clearV1Cache, envelope, respondV1, setCache } from './v1-http.js';

function fakeResponse() {
  const seen = { status: 200, headers: {} as Record<string, string>, body: undefined as unknown };
  const res = {
    set(name: string, value: string) { seen.headers[name] = value; return res; },
    status(code: number) { seen.status = code; return res; },
    type() { return res; },
    json(body: unknown) { seen.body = body; return res; },
    send(text: string) { seen.body = JSON.parse(text); return res; },
    end() { return res; },
  };
  return { res: res as unknown as Response, seen };
}
const request = (etag?: string) => ({ headers: etag ? { 'if-none-match': etag } : {} }) as unknown as Request;
const options = (load: () => Promise<unknown>) => ({ key: 'test', ttlMs: 60_000, cache: 'standard' as const, load });

test('one load serves many requests, and an unchanged answer is a 304', async () => {
  clearV1Cache();
  let loads = 0;
  const load = async () => { loads++; return envelope({ n: 1 }); };
  const first = fakeResponse();
  await respondV1(request(), first.res, options(load));
  assert.equal(first.seen.headers['Cache-Control'], CACHE_POLICIES.standard);
  assert.deepEqual((first.seen.body as { data: unknown }).data, { n: 1 });
  const second = fakeResponse();
  await respondV1(request(first.seen.headers.ETag), second.res, options(load));
  assert.equal(second.seen.status, 304);
  assert.equal(loads, 1);

  clearV1Cache();
  const later = fakeResponse();
  await respondV1(request(), later.res, options(async () => envelope({ n: 1 }, {}, new Date('2030-01-01'))));
  assert.equal(later.seen.headers.ETag, first.seen.headers.ETag, 'generatedAt does not change the ETag');
});

test('a missing thing is a 404; a failure is an uncached 503 that the next request retries', async () => {
  clearV1Cache();
  const missing = fakeResponse();
  await respondV1(request(), missing.res, { ...options(async () => null), key: 'missing', missing: 'No such place' });
  assert.equal(missing.seen.status, 404);
  assert.deepEqual(missing.seen.body, { error: 'No such place' });

  const logged = console.error;
  console.error = () => {};
  try {
    const failed = fakeResponse();
    await respondV1(request(), failed.res, options(async () => { throw new Error('database is down'); }));
    assert.equal(failed.seen.status, 503);
    assert.equal(failed.seen.headers['Cache-Control'], 'no-store');
    assert(!JSON.stringify(failed.seen.body).includes('database'), 'the reason stays in the log');
  } finally {
    console.error = logged;
  }
  const retried = fakeResponse();
  await respondV1(request(), retried.res, options(async () => envelope({ ok: true })));
  assert.equal(retried.seen.status, 200);
});

test('a key is logged as it is, never read as a format, and the reason is cleaned', async (t) => {
  clearV1Cache();
  const log = t.mock.method(console, 'error', () => {});
  await respondV1(request(), fakeResponse().res, { ...options(async () => { throw new Error('GET /x?token=made-up-value failed'); }), key: 'place:%s:%o:%d%%' });
  assert.equal(log.mock.calls.length, 1);
  const parts = log.mock.calls[0].arguments as unknown[];
  // With one argument the console has nothing to put in place of %s, so the line prints as written.
  assert.equal(parts.length, 1);
  assert.match(format(...parts), /^\[v1\] place:%s:%o:%d%% failed: Error: GET \/x\?token=\[redacted\] failed\n/);
});

test('a full store drops its oldest answers, by number and by size, and keeps the newest', async () => {
  let loads = 0;
  const load = (size = 1) => async () => { loads++; return 'x'.repeat(size); };
  const few = new AnswerStore({ maxKeys: 2 });
  for (const key of ['a', 'b', 'c']) await few.read(key, 60_000, load());
  assert.equal(loads, 3);
  await few.read('b', 60_000, load());
  await few.read('c', 60_000, load());
  assert.equal(loads, 3, 'b and c are still kept');
  await few.read('a', 60_000, load());
  assert.equal(loads, 4, 'a, the oldest, was dropped');

  loads = 0;
  const small = new AnswerStore({ maxBytes: 100 });
  await small.read('a', 60_000, load(60));
  await small.read('b', 60_000, load(60));
  await small.read('b', 60_000, load(60));
  assert.equal(loads, 2);
  await small.read('a', 60_000, load(60));
  assert.equal(loads, 3, 'both together were too large');
});

test('an answer still loading is shared even when the store is full', async () => {
  const store = new AnswerStore({ maxKeys: 1 });
  let finish: (value: string) => void = () => {};
  const slow = store.read('slow', 60_000, () => new Promise((resolve) => { finish = resolve; }));
  for (const key of ['a', 'b', 'c']) await store.read(key, 60_000, async () => key);
  const again = store.read('slow', 60_000, async () => assert.fail('a second load'));
  finish('done');
  assert.equal((await again)!.body.toString(), '"done"');
  assert.equal(await again, await slow);
});

test('only a few loads run at once, and a failed one gives up its turn', async () => {
  const store = new AnswerStore({ maxLoads: 2 });
  let running = 0;
  let most = 0;
  const load = (fails: boolean) => async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 2));
    running--;
    if (fails) throw new Error('no');
    return 1;
  };
  const results = await Promise.allSettled(Array.from({ length: 9 }, (_, index) => store.read(`k${index}`, 60_000, load(index % 2 === 0))));
  assert.equal(most, 2);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 4);
});

test('every public preset is public with a CDN lifetime, and the private ones are never stored', () => {
  for (const policy of ['live', 'short', 'standard', 'stable'] as const) {
    const value = CACHE_POLICIES[policy];
    assert.match(value, /^public, max-age=\d+, s-maxage=\d+, stale-while-revalidate=\d+$/, policy);
    const maxAge = Number(/ max-age=(\d+)/.exec(value)?.[1]);
    const sMaxAge = Number(/s-maxage=(\d+)/.exec(value)?.[1]);
    assert(sMaxAge >= maxAge, `${policy}: the CDN, which can be purged, keeps an answer at least as long as a browser`);
  }
  const seconds = (policy: 'live' | 'short' | 'standard' | 'stable') => Number(/s-maxage=(\d+)/.exec(CACHE_POLICIES[policy])?.[1]);
  assert(seconds('live') < seconds('short') && seconds('short') < seconds('standard') && seconds('standard') < seconds('stable'));
  assert.equal(CACHE_POLICIES.private, 'no-store');
  assert.match(CACHE_POLICIES.stream, /no-store/);
  assert.match(CACHE_POLICIES.stream, /no-transform/);
});

test('cache() is tagged with its policy and sets it; setCache sets one directly', () => {
  const middleware = cache('stable');
  assert.equal(middleware.cachePolicy, 'stable');
  const { res, seen } = fakeResponse();
  let nextCalled = false;
  middleware({} as Request, res, () => { nextCalled = true; });
  assert(nextCalled);
  assert.equal(seen.headers['Cache-Control'], CACHE_POLICIES.stable);
  setCache(res, 'live');
  assert.equal(seen.headers['Cache-Control'], CACHE_POLICIES.live);
});

test('cacheDefaults: no-store unless a route says otherwise, and never a public error', async () => {
  const app = express();
  app.use(cacheDefaults);
  app.get('/public', cache('standard'), (_req, res) => { res.json({ ok: true }); });
  app.get('/unmarked', (_req, res) => { res.json({ ok: true }); });
  app.get('/public-404', cache('standard'), (_req, res) => { res.status(404).json({ error: 'Not found' }); });
  app.get('/public-503', (_req, res) => { setCache(res, 'stable').status(503).json({ error: 'Down' }); });
  app.get('/public-304', cache('standard'), (_req, res) => { res.status(304).end(); });
  app.get('/throws', cache('standard'), () => { throw new Error('boom'); });
  app.use((_req: Request, res: Response) => { res.status(404).json({ error: 'Not Found' }); });
  app.use((_error: Error, _req: Request, res: Response, _next: express.NextFunction) => { res.status(500).json({ error: 'Internal' }); });
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const header = async (path: string) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      await response.arrayBuffer();
      return [response.status, response.headers.get('cache-control')];
    };
    assert.deepEqual(await header('/public'), [200, CACHE_POLICIES.standard]);
    assert.deepEqual(await header('/unmarked'), [200, 'no-store']);
    assert.deepEqual(await header('/public-404'), [404, 'no-store']);
    assert.deepEqual(await header('/public-503'), [503, 'no-store']);
    assert.deepEqual(await header('/public-304'), [304, CACHE_POLICIES.standard]);
    assert.deepEqual(await header('/throws'), [500, 'no-store']);
    assert.deepEqual(await header('/no-such-route'), [404, 'no-store']);
  } finally {
    server.close();
  }
});
