import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response } from 'express';
import { clearV1Cache, envelope, respondV1 } from './v1-http.js';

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
const options = (load: () => Promise<unknown>) => ({ key: 'test', ttlMs: 60_000, maxAgeSeconds: 300, load });

test('one load serves many requests, and an unchanged answer is a 304', async () => {
  clearV1Cache();
  let loads = 0;
  const load = async () => { loads++; return envelope({ n: 1 }); };
  const first = fakeResponse();
  await respondV1(request(), first.res, options(load));
  assert.equal(first.seen.headers['Cache-Control'], 'public, max-age=300, stale-while-revalidate=300');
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
