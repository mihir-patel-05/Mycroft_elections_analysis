import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { apiLimitFor, apiRateLimits } from './public-rate-limit.js';

describe('apiLimitFor', () => {
  it('counts what is answered from memory apart from the public allowance', () => {
    for (const path of ['/v1/bootstrap', '/V1/bootstrap', '/v1/contests/abc/results/current', '/v1/sources/status', '/prediction-markets/kalshi/stream', '/live-streams', '/war-room/flags']) {
      assert.equal(apiLimitFor(path), 'cached', path);
    }
  });

  it('gives admin routes their own', () => {
    for (const path of ['/admin', '/Admin/stats', '/admin/live-streams', '/admin/war-room/flags']) assert.equal(apiLimitFor(path), 'admin', path);
  });

  it('counts everything else as public', () => {
    for (const path of ['/prediction-markets', '/prediction-markets/history', '/elections/states/counts', '/early-vote', '/v1x', '/administrator', '/chat', '/war-room/flagsx', '/war-room', '//admin/stats']) {
      assert.equal(apiLimitFor(path), 'public', path);
    }
  });
});

describe('apiRateLimits', () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api', apiRateLimits({ admin: 2, cached: 4, public: 3 }));
  app.use('/api', (_req, res) => { res.json({ ok: true }); });
  let server: ReturnType<typeof app.listen>;
  before(async () => { await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); }); });
  after(() => { server.close(); });

  /** How many of `count` requests are answered. Each visitor has an address of its own. */
  const answered = async (count: number, ip: (index: number) => string, path: string) => {
    let ok = 0;
    for (let index = 0; index < count; index++) {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers: { 'X-Forwarded-For': ip(index) } });
      await response.arrayBuffer();
      if (response.status === 200) ok++;
      else assert.equal(response.status, 429);
    }
    return ok;
  };

  it('limits each kind of path, per visitor', async () => {
    assert.equal(await answered(6, () => '192.0.2.1', '/api/v1/bootstrap'), 4);
    assert.equal(await answered(6, () => '192.0.2.1', '/api/polls'), 3, 'the cached reads did not use up the public allowance');
    assert.equal(await answered(6, () => '192.0.2.2', '/api/v1/bootstrap'), 4, 'another visitor has an allowance of its own');
  });

  it('counts an admin path with an extra slash as admin', async () => {
    assert.equal(await answered(2, () => '192.0.2.3', '/api/admin/stats'), 2);
    assert.equal(await answered(3, () => '192.0.2.3', '/api//admin/stats'), 0);
  });

  it('counts the addresses of one IPv6 network together', async () => {
    assert.equal(await answered(6, (index) => `2001:db8:0:1::${index + 1}`, '/api/polls'), 3);
    assert.equal(await answered(1, () => '2001:db8:0:2::1', '/api/polls'), 1);
  });
});
