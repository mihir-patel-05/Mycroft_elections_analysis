import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { marketTickWriter, TickBuffer, tickRow } from './ticks.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// Times in 2094 and ZZTEST tickers, so the test never reads or removes real ticks.
const BASE = Date.UTC(2094, 0, 1);
const TICKER = 'ZZTEST-TICKS-28-D';
let db: PrismaClient;

before(() => {
  if (testDatabaseUrl) db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
});

after(async () => {
  if (!testDatabaseUrl) return;
  await db.marketTick.deleteMany({ where: { marketTicker: { startsWith: 'ZZTEST-' } } });
  await db.$disconnect();
});

test('a row the database cannot store is left out, and the rest of its batch is saved', { skip: !testDatabaseUrl }, async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const row = { marketTicker: `${TICKER}-BATCH`, eventTicker: 'ZZTEST-TICKS-28', yesBid: 0.4, yesAsk: 0.5, lastPrice: null, volume: null, openInterest: null, dollarVolume: null, receivedAt: new Date(BASE) };
  const buffer = new TickBuffer(marketTickWriter(db));
  const add = (n: number, more: object = {}) => buffer.push({ ...row, yesBid: n / 1000, ts: new Date(BASE + n), ...more });
  for (let n = 1; n <= 20; n += 1) add(n);
  add(21, { volume: 1e19 });
  add(22, { ts: new Date(NaN) });
  add(23, { yesAsk: 70 });
  add(24);
  assert.equal(await buffer.flush(), 21);
  assert.deepEqual([buffer.size, buffer.rejected, errors.mock.callCount()], [0, 3, 3]);
  assert.equal(await db.marketTick.count({ where: { marketTicker: row.marketTicker } }), 21);

  // When the database is the problem, nothing is given up.
  const down = new PrismaClient({ datasources: { db: { url: 'postgresql://nobody@127.0.0.1:1/none' } } });
  const waiting = new TickBuffer(marketTickWriter(down));
  waiting.push({ ...row, ts: new Date(BASE) });
  assert.equal(await waiting.flush(), 0);
  assert.deepEqual([waiting.size, waiting.rejected], [1, 0]);
  await down.$disconnect();
});

test('ticks land in market_ticks with their key, numbers and nulls, and a resent tick is skipped', { skip: !testDatabaseUrl }, async () => {
  const buffer = new TickBuffer(marketTickWriter(db));
  const received = new Date(BASE + 500);
  const message = { market_ticker: TICKER, yes_bid_dollars: '0.4200', yes_ask_dollars: '0.4300', price_dollars: '0.4300', volume_fp: '5716.25', dollar_volume: 2858, ts_ms: BASE };
  buffer.push(tickRow(message, 'ZZTEST-TICKS-28', received));
  buffer.push(tickRow({ ...message, yes_bid_dollars: '0' }, 'ZZTEST-TICKS-28', received));
  buffer.push(tickRow({ ...message, yes_ask_dollars: '0.4400', ts_ms: BASE + 1000 }, 'ZZTEST-TICKS-28', received));
  assert.equal(await buffer.flush(), 3);

  const rows = await db.marketTick.findMany({ where: { marketTicker: TICKER }, orderBy: [{ ts: 'asc' }, { seq: 'asc' }] });
  assert.deepEqual(rows.map((row) => [row.ts.getTime() - BASE, row.seq, row.yesBid?.toNumber() ?? null, row.yesAsk?.toNumber(), row.lastPrice?.toNumber()]), [
    [0, 0, 0.42, 0.43, 0.43],
    [0, 1, null, 0.43, 0.43],
    [1000, 0, 0.42, 0.44, 0.43],
  ]);
  assert.equal(rows[0].eventTicker, 'ZZTEST-TICKS-28');
  assert.equal(rows[0].volume?.toNumber(), 5716.25);
  assert.equal(rows[0].dollarVolume, 2858n);
  assert.equal(rows[0].openInterest, null);

  // After a restart the same tick comes again with the same key: skipped, not an error.
  const again = new TickBuffer(marketTickWriter(db));
  again.push(tickRow(message, 'ZZTEST-TICKS-28', new Date(BASE + 9000)));
  assert.equal(await again.flush(), 0);
  assert.equal(await db.marketTick.count({ where: { marketTicker: TICKER } }), 3);
});
