import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import { errorHandler } from '../middleware/error-handler.js';

// No database is listening there, so every query fails. The session check, which would fail first, is taken out.
process.env.DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';

let base: string;
let server: ReturnType<ReturnType<typeof express>['listen']>;
before(async () => {
  const { adminLiveStreamsRouter } = await import('./live-streams.routes.js');
  const { adminWarRoomFlagsRouter } = await import('./war-room-flags.routes.js');
  for (const router of [adminLiveStreamsRouter, adminWarRoomFlagsRouter]) router.stack = router.stack.filter((layer) => layer.route);
  const app = express();
  app.use(express.json());
  app.use('/live-streams', adminLiveStreamsRouter);
  app.use('/flags', adminWarRoomFlagsRouter);
  app.use(errorHandler({ showDetails: false }));
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server?.closeAllConnections();
  server?.close();
  const { prisma } = await import('../config/database.js');
  await prisma.$disconnect();
});

test('an admin whose change could not be saved is told so', async () => {
  const logged = console.error;
  console.error = () => {};
  try {
    const send = (path: string, method = 'GET', body?: object) => fetch(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    for (const answer of [
      send('/live-streams'), send('/live-streams/panel', 'PUT', { shown: false }), send('/live-streams/abc', 'PUT', { isEnabled: false }),
      send('/flags/control_banner', 'PUT', { enabled: false }),
    ]) assert.equal((await answer).status, 500);
    assert.equal((await send('/flags/toString', 'PUT', { enabled: false })).status, 404);
  } finally {
    console.error = logged;
  }
});
