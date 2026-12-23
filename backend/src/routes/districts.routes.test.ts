import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, mock, test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
// With no key nothing is sent to Geocodio: a good address gets as far as "unavailable".
process.env.GEOCODIO_API_KEY = '';

let base: string;
let close: () => Promise<unknown>;

before(async () => {
  const { default: express } = await import('express');
  const { default: router } = await import('./districts.routes.js');
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/districts', router);
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/districts/lookup`;
  close = () => new Promise((resolve) => server.close(resolve));
});

after(() => close());

const post = (body: unknown, ip = '192.0.2.1') =>
  fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });

test('an address is taken from the body, or from the URL for older pages', async () => {
  for (const response of [await post({ address: '500 Congress Ave, Austin, TX' }), await fetch(`${base}?address=78701`)]) {
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const body of [{}, { address: 'x' }, { address: 'x'.repeat(201) }, { address: { not: 'x' } }, []]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body).slice(0, 40));
  }
  assert.equal((await fetch(base)).status, 400);
});

test('both forms count against one limit', async () => {
  const ip = '192.0.2.2';
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await post({ address: '78701' }, ip)).status, 503);
    assert.equal((await fetch(`${base}?address=78701`, { headers: { 'X-Forwarded-For': ip } })).status, 503);
  }
  assert.equal((await post({ address: '78701' }, ip)).status, 429);
});

test('one visitor has a daily limit as well as the short one', async () => {
  const ip = '192.0.2.3';
  let answered = 0;
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    for (let window = 0; window < 5; window++) {
      for (let attempt = 0; attempt < 20; attempt++) if ((await post({ address: '78701' }, ip)).status !== 429) answered++;
      mock.timers.tick(15 * 60 * 1000 + 1);
    }
  } finally {
    mock.timers.reset();
  }
  assert.equal(answered, 60);
});
