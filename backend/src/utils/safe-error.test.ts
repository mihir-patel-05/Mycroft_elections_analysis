import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { logError, safeErrorText } from './safe-error.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const failure = async (work: Promise<unknown>): Promise<Error> => work.then(() => assert.fail('it worked'), (error: Error) => error);
const logged = (t: { mock: typeof import('node:test').mock }, error: unknown) => {
  const log = t.mock.method(console, 'error', () => {});
  logError('❌ It failed:', error);
  const lines = log.mock.calls.map(({ arguments: args }) => args.join(' '));
  log.mock.restore();
  assert.equal(lines.length, 1);
  return lines[0];
};

test('an ordinary error keeps its message, and secrets are removed from it', () => {
  assert.equal(safeErrorText(new Error('Kalshi REST returned 429')), 'Kalshi REST returned 429');
  assert.equal(safeErrorText('socket hang up'), 'socket hang up');
  assert.equal(safeErrorText(undefined), 'undefined');
  assert.equal(safeErrorText(new Error('GET /x?api_key=abc123&cycle=2026 failed')), 'GET /x?api_key=[redacted]&cycle=2026 failed');
  assert.equal(safeErrorText(new Error('x'.repeat(5000))).length, 2000);
});

test('the log gets the name, code, message and place, and nothing else that hangs on the error', (t) => {
  const error = Object.assign(new TypeError('fetch failed for token=abc123\n    at main street'), { code: 'ECONNRESET', config: { headers: { 'X-Api-Key': 'abc123' } }, cause: new Error('abc123') });
  const line = logged(t, error);
  assert.match(line, /^❌ It failed: TypeError ECONNRESET: fetch failed for token=\[redacted\]/);
  assert.match(line, /\n\s+at .*safe-error\.test\.ts/);
  assert(!line.includes('abc123'));
  assert.equal(logged(t, 'plain text'), '❌ It failed: plain text');
});

test('a Prisma error says what failed and why, without the query\'s arguments, the row or the address', { skip: !testDatabaseUrl }, async (t) => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const down = new PrismaClient({ datasources: { db: { url: 'postgresql://someone:hunter2pass@127.0.0.1:1/none' } } });
  try {
    const invalid = await failure(db.candidate.findMany({ where: { name: { contains: 'Visitor Search', mode: 5 as never } } }));
    assert(invalid.message.includes('Visitor Search'), 'Prisma quotes it, so this test means something');
    assert.match(safeErrorText(invalid), /^db\.candidate\.findMany\(\): Argument `mode`: Invalid value provided/);
    assert(!logged(t, invalid).includes('Visitor Search'));

    const tick = { marketTicker: 'ZZTEST-SAFE-ERROR', ts: new Date(), seq: 0, eventTicker: 'Visitor Search', receivedAt: new Date() };
    const overflow = safeErrorText(await failure(db.marketTick.createMany({ data: [{ ...tick, yesBid: 50 }] })));
    assert.match(overflow, /^db\.marketTick\.createMany\(\): .*22003.*numeric field overflow/);
    assert(!overflow.includes('→') && !overflow.includes('Visitor'), overflow);
    assert.match(safeErrorText(await failure(db.marketTick.createMany({ data: [{ ...tick, ts: new Date(8.64e15) }] }))), /^db\.marketTick\.createMany\(\): Could not convert an argument value/);

    const unreachable = safeErrorText(await failure(down.marketTick.count()));
    assert.match(unreachable, /^down\.marketTick\.count\(\): Can't reach database server at its address/);
    assert(!/127\.0\.0\.1|hunter2/.test(unreachable), unreachable);

    const raw = safeErrorText(await failure(db.$queryRaw`SELECT ${'Visitor Search'}::int`));
    assert.match(raw, /\$queryRaw\(\): Raw query failed\. Code: `22P02`.*invalid input syntax for type integer: removed/);
    const row = safeErrorText(await failure(db.$executeRaw`INSERT INTO data_sources (key) VALUES ('Visitor Search')`));
    assert.match(row, /Code: `23502`.*Failing row contains removed values/);
    assert(!row.includes('Visitor'), row);
  } finally {
    await db.marketTick.deleteMany({ where: { marketTicker: 'ZZTEST-SAFE-ERROR' } });
    await db.$disconnect();
    await down.$disconnect();
  }
});
