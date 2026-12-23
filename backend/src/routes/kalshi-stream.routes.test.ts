import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';

const PATH = '/api/prediction-markets/kalshi/stream';
let server: http.Server;
let feed: typeof import('../services/kalshi/live-feed.js').kalshiLiveFeed;
let openStreams: () => number;
let listenersAtRest: number;

/** Opens the stream and resolves once the answer starts; `close` hangs up as a closed tab would. */
function open(options: { body?: string; ip?: string } = {}) {
  return new Promise<{ status: number; response: http.IncomingMessage; close: () => void }>((resolve, reject) => {
    const request = http.request({
      port: (server.address() as AddressInfo).port,
      path: PATH,
      agent: false,
      headers: {
        'X-Forwarded-For': options.ip ?? '192.0.2.1',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(options.body) }),
      },
    });
    request.on('response', (response) => {
      response.on('error', () => {});
      resolve({ status: response.statusCode ?? 0, response, close: () => request.destroy() });
    });
    request.on('error', reject);
    request.end(options.body);
  });
}

async function until(done: () => boolean | Promise<boolean>, message: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(message);
}

before(async () => {
  const { default: express } = await import('express');
  const { default: router, streamClientCount } = await import('./prediction-markets.routes.js');
  ({ kalshiLiveFeed: feed } = await import('../services/kalshi/live-feed.js'));
  openStreams = streamClientCount;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  // As in server.ts, something asynchronous (the rate limiter) runs before the route, after the body has been read.
  app.use((_req, _res, next) => { setTimeout(next, 5); });
  app.use('/api/prediction-markets', router);
  server = app.listen(0);
  listenersAtRest = feed.listenerCount('quotes');
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  const { prisma } = await import('../config/database.js');
  await prisma.$disconnect();
});

test('a stream opened by a GET with a body gives its slot back when the visitor leaves', async () => {
  for (const body of [undefined, '', '{}']) {
    const streams = await Promise.all(Array.from({ length: 10 }, () => open({ body, ip: '192.0.2.10' })));
    assert.deepEqual(streams.map((stream) => stream.status), Array(10).fill(200));
    assert.equal((await open({ ip: '192.0.2.10' })).status, 429, 'ten streams is the limit for one address');
    for (const stream of streams) stream.close();
    await until(() => openStreams() === 0, `slots still taken with body ${JSON.stringify(body)}`);
  }
  assert.equal(feed.listenerCount('quotes'), listenersAtRest, 'no listener is left on the feed');
});

test('a visitor who left before the stream starts takes no slot', async () => {
  const request = http.request({ port: (server.address() as AddressInfo).port, path: PATH, agent: false });
  request.on('error', () => {});
  request.end();
  await new Promise<void>((resolve) => request.on('socket', (socket) => socket.on('connect', () => setTimeout(resolve, 1))));
  request.destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(openStreams(), 0);
});
