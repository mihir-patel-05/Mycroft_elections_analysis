import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, mock, test } from 'node:test';
import { AxiosError, type AxiosResponse } from 'axios';
import express, { type Express } from 'express';
import { errorHandler } from './middleware/error-handler.js';

/** The app as server.ts starts it, without its jobs. No database is listening, and nothing here needs one. */
process.env.DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';
process.env.NODE_ENV = 'production';
process.env.RESEARCHER_JWT_SECRET = 'test-only-researcher-secret-0123456789';
process.env.FRONTEND_URL = 'https://web.example';
process.env.FEATURE_ELECTION_DASHBOARD = 'true';
process.env.RESULTS_READ_SOURCE = 'fixtures';
process.env.RESULTS_PROVIDER_MOCK_ENABLED = 'true';
process.env.PUBLIC_RATE_LIMIT_MAX = '5';
process.env.CACHED_RATE_LIMIT_MAX = '10';

let server: ReturnType<Express['listen']>;
let port: number;
before(async () => {
  const { app } = await import('./app.js');
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  port = (server.address() as AddressInfo).port;
});
after(async () => {
  server?.close();
  const { prisma } = await import('./config/database.js');
  await prisma.$disconnect();
});

interface Sent { method?: string; ip: string; headers?: Record<string, string>; body?: string; to?: number }
/** `fetch` tidies a path before sending it, so this sends it as written. */
const send = (path: string, { method = 'GET', ip, headers = {}, body, to = port }: Sent) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
    const sent = request({ host: '127.0.0.1', port: to, path, method, headers: { 'X-Forwarded-For': ip, ...headers } }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, text }));
    });
    sent.on('error', reject);
    sent.end(body);
  });

/** Everything logged while `work` runs. */
async function logged(work: () => Promise<void>) {
  const lines: string[] = [];
  const { inspect } = await import('node:util');
  const spies = (['log', 'warn', 'error'] as const).map((name) => mock.method(console, name, (...args: unknown[]) => { lines.push(args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg))).join(' ')); }));
  try {
    await work();
  } finally {
    for (const spy of spies) spy.mock.restore();
  }
  return lines;
}
const JSON_TYPE = { 'Content-Type': 'application/json' };

test('a body that can\'t be read is a 4xx, counts against the limit, and is never logged', async () => {
  const bad = '{"username":"someone","password":"made-up-password",}';
  const statuses: number[] = [];
  const lines = await logged(async () => {
    for (let index = 0; index < 7; index++) {
      const answer = await send('/api/auth/researcher/login', { method: 'POST', ip: '192.0.2.10', headers: JSON_TYPE, body: bad });
      statuses.push(answer.status);
      assert(!answer.text.includes('made-up'), answer.text);
    }
  });
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429, 429]);
  assert(!lines.join('\n').includes('made-up'), lines.join('\n'));
  assert.deepEqual(lines, Array(5).fill('[client error] 400 entity.parse.failed POST /api/auth/researcher/login'));

  await logged(async () => {
    const large = await send('/api/auth/google', { method: 'POST', ip: '192.0.2.11', headers: JSON_TYPE, body: JSON.stringify({ text: 'x'.repeat(200_000) }) });
    assert.equal(large.status, 413);
    const path = await send('/api/v1/places/%ff', { ip: '192.0.2.11' });
    assert.deepEqual([path.status, path.headers['cache-control']], [400, 'no-store']);
  });
});

test('reads from memory, admin and everything else each have a limit, whatever the path looks like', async () => {
  const ip = '192.0.2.12';
  await logged(async () => {
    // Which requests were turned away. What the others answer depends on the results in the database, which other tests change.
    const refused = async (path: string, count: number) => {
      const seen: boolean[] = [];
      for (let index = 0; index < count; index++) seen.push((await send(path, { ip })).status === 429);
      return seen;
    };
    assert.deepEqual(await refused('/api/v1/bootstrap', 11), [...Array(10).fill(false), true]);
    assert.deepEqual(await refused('/api/health/live', 6), [...Array(5).fill(false), true]);
    const admin = await send('/api//admin/stats', { ip });
    assert.deepEqual([admin.status, admin.headers['ratelimit-limit']], [401, '500']);
  });
});

test('an error of ours is a 500 without its details, and its other fields are not logged', async () => {
  const failing = express();
  failing.get('/upstream', () => {
    // A provider said 404. That is not the visitor's mistake.
    throw Object.assign(new AxiosError('Request failed with status code 404', 'ERR_BAD_REQUEST', undefined, undefined, { status: 404 } as AxiosResponse), { body: 'made-up-secret' });
  });
  failing.get('/search', () => {
    throw Object.assign(new Error('\nInvalid `db.candidate.findMany()` invocation:\n\n{ where: { name: "made-up-secret" } }\n\nArgument `mode`: Invalid value provided.'), { name: 'PrismaClientValidationError' });
  });
  failing.use(errorHandler({ showDetails: false }));
  const other = failing.listen(0, '127.0.0.1');
  await new Promise((resolve) => other.once('listening', resolve));
  try {
    const lines = await logged(async () => {
      const answer = await send('/upstream', { ip: '192.0.2.13', to: (other.address() as AddressInfo).port });
      assert.equal(answer.status, 500);
      assert.deepEqual(JSON.parse(answer.text), { error: 'Internal Server Error', message: 'Something went wrong' });
    });
    assert.equal(lines.length, 1);
    assert.match(lines[0], /Request failed with status code 404/);
    assert(!lines[0].includes('made-up-secret'));

    const [search] = await logged(async () => {
      assert.equal((await send('/search', { ip: '192.0.2.13', to: (other.address() as AddressInfo).port })).status, 500);
    });
    assert.match(search, /Argument `mode`: Invalid value provided/);
    assert(!search.includes('made-up-secret'), 'the search text stays out of the log');
  } finally {
    other.close();
  }
});

test('CORS: the answer varies by origin, the cookie is for sign-in only, and refused origins are logged once', async () => {
  const ip = '192.0.2.14';
  const from = (Origin: string, path = '/api/v1/bootstrap', rest: Partial<Sent> = {}) => send(path, { ip, headers: { Origin }, ...rest });
  const lines = await logged(async () => {
    const allowed = await from('https://web.example');
    assert.equal(allowed.headers['access-control-allow-origin'], 'https://web.example');
    assert.equal(allowed.headers['access-control-allow-credentials'], undefined);
    const signIn = await send('/api/auth/me', { ip, method: 'OPTIONS', headers: { Origin: 'https://web.example', 'Access-Control-Request-Method': 'GET' } });
    assert.deepEqual([signIn.status, signIn.headers['access-control-allow-credentials']], [204, 'true']);

    const long = `https://${'a'.repeat(500)}.example`;
    for (const origin of ['https://other.example', 'https://other.example', long]) {
      const refused = await from(origin);
      assert.equal(refused.headers['access-control-allow-origin'], undefined);
      assert.match(String(refused.headers.vary), /\bOrigin\b/);
    }
    for (let index = 0; index < 40; index++) await from(`https://made-up-${index}.example`, '/');
  });
  const refusals = lines.filter((line) => line.startsWith('[CORS]'));
  assert.equal(refusals.filter((line) => line.includes('other.example')).length, 1);
  assert.equal(refusals.length, 20);
  assert(refusals.every((line) => line.length < 150 && !line.includes('web.example')), 'cut short, and without the list of allowed origins');
});

test('answers and errors tell browsers to use https from now on', async () => {
  await logged(async () => {
    for (const path of ['/', '/api/no-such-route']) {
      assert.equal((await send(path, { ip: '192.0.2.15' })).headers['strict-transport-security'], 'max-age=31536000', path);
    }
  });
});
