import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';

let server: Server;
let lobbies: typeof import('../services/lobby.service.js').lobbyService;

const get = async (path: string, ip: string) => {
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers: { 'X-Forwarded-For': ip } });
  return { status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json() as any };
};

before(async () => {
  const { default: express } = await import('express');
  const { default: router } = await import('./candidates.routes.js');
  ({ lobbyService: lobbies } = await import('../services/lobby.service.js'));
  const app = express();
  app.set('trust proxy', 1);
  app.use(router);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  const { prisma } = await import('../config/database.js');
  await prisma.$disconnect();
});

test('one address with many slow breakdowns is told to wait, and another gets the next turn', async (t) => {
  const started: string[] = [];
  const release: Array<() => void> = [];
  t.mock.method(lobbies, 'getLobbyBreakdown', (id: string) => {
    started.push(id);
    return new Promise((resolve) => release.push(() => resolve({} as never)));
  });
  const until = async (done: () => boolean) => {
    for (let attempt = 0; attempt < 200 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert(done());
  };
  const answers: number[] = [];
  const busy = Array.from({ length: 23 }, (_, index) => get(`/busy-${index}/lobby-breakdown`, '192.0.2.62').then((answer) => { answers.push(answer.status); return answer; }));
  // Two run, twenty wait, and one is refused.
  await until(() => answers.length === 1);
  const other = get('/other/lobby-breakdown', '192.0.2.63');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(started.length, 2);
  release.shift()!();
  await until(() => started.length === 3);
  assert.equal(started[2], 'other');

  const running = setInterval(() => release.splice(0).forEach((done) => done()), 1);
  const all = await Promise.all(busy);
  clearInterval(running);
  assert.equal((await other).status, 200);
  const refused = all.filter((answer) => answer.status !== 200);
  assert.deepEqual(refused.map(({ status, retryAfter }) => [status, retryAfter]), [[503, '10']]);
});
