import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';

// No database is listening there, so an answer that needs one is a 503.
process.env.DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';

let base: string;
let server: ReturnType<ReturnType<typeof express>['listen']>;
before(async () => {
  const { default: routes } = await import('./history-v1.routes.js');
  const app = express();
  app.use('/api/v1', routes);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(async () => {
  server?.close();
  const { prisma } = await import('../config/database.js');
  await prisma.$disconnect();
});

test('a place that never existed is answered without the database', async () => {
  const logged = console.error;
  console.error = () => {};
  try {
    for (const id of ['01000', '56999', 'PA-99']) {
      const response = await fetch(`${base}/places/${id}`);
      assert.deepEqual([response.status, await response.json()], [404, { error: 'We have no results for this place.' }], id);
    }
    assert.equal((await fetch(`${base}/places/constructor`)).status, 400);
    assert.equal((await fetch(`${base}/places/42101`)).status, 503, 'a real one is read');
  } finally {
    console.error = logged;
  }
});
