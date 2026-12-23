import assert from 'node:assert/strict';
import http from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';

const PATH = '/api/prediction-markets/kalshi/stream';
let server: http.Server;
let feed: typeof import('../services/kalshi/live-feed.js').kalshiLiveFeed;
let openStreams: () => number;
let backlogLimit: number;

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
  const { default: router, streamClientCount, MAX_STREAM_BACKLOG_BYTES } = await import('./prediction-markets.routes.js');
  ({ kalshiLiveFeed: feed } = await import('../services/kalshi/live-feed.js'));
  openStreams = streamClientCount;
  backlogLimit = MAX_STREAM_BACKLOG_BYTES;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  // As in server.ts, something asynchronous (the rate limiter) runs before the route, after the body has been read.
  app.use((_req, _res, next) => { setTimeout(next, 5); });
  app.use('/api/prediction-markets', router);
  server = app.listen(0);
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  const { prisma } = await import('../config/database.js');
  await prisma.$disconnect();
});

test('a stream opened by a GET with a body gives its slot back when the visitor leaves', async () => {
  for (const [index, body] of [undefined, '', '{}'].entries()) {
    const ip = `192.0.2.${10 + index}`;
    const streams = await Promise.all(Array.from({ length: 10 }, () => open({ body, ip })));
    assert.deepEqual(streams.map((stream) => stream.status), Array(10).fill(200));
    assert.equal((await open({ ip })).status, 429, 'ten streams is the limit for one address');
    for (const stream of streams) stream.close();
    await until(() => openStreams() === 0, `slots still taken with body ${JSON.stringify(body)}`);
  }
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

test('a stream gets the board, then every change, and a new one never starts behind', async () => {
  const market = { ticker: 'T-D', eventTicker: 'T', race: 'PA-07', scope: 'HOUSE_DISTRICT', stateCode: 'PA', districtCode: '07', outcome: 'D', party: 'D', url: null, seed: { last: '0.40' } };
  feed.setCatalog([market as never]);
  feed.emit('snapshot');
  const pricesOf = (text: string) => [...text.matchAll(/"pricePercent":(\d+)/g)].map((match) => Number(match[1]));
  const read = async (ip: string) => {
    const stream = await open({ ip });
    let text = '';
    stream.response.setEncoding('utf8').on('data', (chunk) => { text += chunk; });
    return { ...stream, text: () => text };
  };
  const first = await read('192.0.2.20');
  await until(() => first.text().includes('event: snapshot'), 'no board on connect');
  assert.deepEqual(pricesOf(first.text()), [40]);

  const delta = feed.applyTicker({ market_ticker: 'T-D', price_dollars: '0.55' } as never)!;
  feed.emit('quotes', [delta]);
  const second = await read('192.0.2.21');
  await until(() => first.text().includes('event: quotes') && second.text().includes('event: snapshot'), 'no change sent');
  assert.deepEqual(pricesOf(first.text()), [40, 55]);
  assert.deepEqual(pricesOf(second.text()), [55]);
  first.close();
  second.close();
  await until(() => openStreams() === 0, 'slots still taken');
});

test('a visitor who stops reading is disconnected', async () => {
  const stream = await open({ ip: '192.0.2.30' });
  stream.response.pause();
  const big = [{ ticker: 'x'.repeat(1024 * 1024) }];
  for (let sent = 0; sent < 64 && openStreams() > 0; sent++) {
    feed.emit('quotes', big);
    await new Promise((resolve) => setImmediate(resolve));
  }
  await until(() => openStreams() === 0, `still connected with more than ${backlogLimit} bytes waiting`);
});

test('one address can open only so many new streams a minute', async () => {
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 31; attempt++) {
    const stream = await open({ ip: '192.0.2.40' });
    statuses.push(stream.status);
    stream.close();
    await until(() => openStreams() === 0, 'slot still taken');
  }
  assert.deepEqual(statuses, [...Array(30).fill(200), 429]);
  const other = await open({ ip: '192.0.2.41' });
  assert.equal(other.status, 200);
  other.close();
});

/** Sends `count` stream requests on one connection without waiting for an answer. */
async function openTogether(count: number, ip: string) {
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  socket.on('error', () => {});
  await new Promise((resolve) => socket.once('connect', resolve));
  socket.write(`GET ${PATH} HTTP/1.1\r\nHost: test\r\nX-Forwarded-For: ${ip}\r\n\r\n`.repeat(count));
  return socket;
}

test('streams that share one connection all give their slots back when it closes', async () => {
  const warnings: Error[] = [];
  const onWarning = (warning: Error) => warnings.push(warning);
  process.on('warning', onWarning);
  // The second round finds every slot of the first one free.
  for (let round = 0; round < 2; round++) {
    const socket = await openTogether(12, '192.0.2.50');
    await until(() => openStreams() === 10, 'ten streams is the limit for one address, on one connection too');
    socket.destroy();
    await until(() => openStreams() === 0, `slots still taken after round ${round + 1}`);
  }
  await new Promise((resolve) => setImmediate(resolve));
  process.off('warning', onWarning);
  assert.deepEqual(warnings, []);
});

test('a visitor who stops reading several streams on one connection is disconnected', async () => {
  const socket = await openTogether(3, '192.0.2.51');
  socket.pause();
  await until(() => openStreams() === 3, 'not all open');
  const big = [{ ticker: 'x'.repeat(1024 * 1024) }];
  for (let sent = 0; sent < 64 && openStreams() > 0; sent++) {
    feed.emit('quotes', big);
    await new Promise((resolve) => setImmediate(resolve));
  }
  await until(() => openStreams() === 0, `still connected with more than ${backlogLimit} bytes waiting`);
  socket.destroy();
});
