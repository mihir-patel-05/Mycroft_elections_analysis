import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TickBuffer, tickRow, type TickRow } from './ticks.js';

const received = new Date('2026-12-21T15:00:00.500Z');
// Shaped like the ticker channel's example (docs.kalshi.com/websockets/market-ticker), on a followed market.
const message = {
  market_ticker: 'CONTROLH-2028-D', price_dollars: '0.7800', yes_bid_dollars: '0.7800', yes_ask_dollars: '0.8100',
  volume_fp: '127012.96', open_interest_fp: '80211.00', dollar_volume: 63506, ts: 1_766_329_200, ts_ms: 1_766_329_200_123,
};

test('a tick keeps Kalshi\'s time and prices as numbers; 0 and 1 are "no quote", never 0', () => {
  const row = tickRow(message, 'CONTROLH-2028', received)!;
  assert.deepEqual({ ...row, dollarVolume: row.dollarVolume?.toString() }, {
    marketTicker: 'CONTROLH-2028-D', ts: new Date(1_766_329_200_123), eventTicker: 'CONTROLH-2028',
    yesBid: 0.78, yesAsk: 0.81, lastPrice: 0.78, volume: 127012.96, openInterest: 80211, dollarVolume: '63506', receivedAt: received,
  });
  const bare = tickRow({ market_ticker: 'X-1', yes_bid_dollars: '0.0000', yes_ask_dollars: '1.0000', ts: 1_766_329_200 }, 'X', received)!;
  assert.deepEqual([bare.yesBid, bare.yesAsk, bare.lastPrice, bare.volume, bare.dollarVolume], [null, null, null, null, null]);
  assert.equal(bare.ts.getTime(), 1_766_329_200_000, 'seconds when ts_ms is missing');
  assert.equal(tickRow({ market_ticker: 'X-1' }, 'X', received)!.ts, received, 'our time when Kalshi sends none');
  assert.equal(tickRow({}, 'X', received), null);
});

test('a time that cannot be right is replaced: by the seconds field, else by ours', () => {
  const ts = (more: object) => tickRow({ market_ticker: 'X-1', ...more }, 'X', received)!.ts.getTime();
  for (const bad of [NaN, Infinity, 9e15, -9e15, 0, received.getTime() + 2 * 86_400_000, 'abc', null]) {
    assert.equal(ts({ ts_ms: bad }), received.getTime(), String(bad));
    assert.equal(ts({ ts_ms: bad, ts: 1_766_329_200 }), 1_766_329_200_000, String(bad));
    assert.equal(ts({ ts: bad }), received.getTime(), `${bad} seconds`);
  }
  assert.equal(ts({ ts_ms: received.getTime() + 60_000 }), received.getTime() + 60_000, 'clocks differ a little');
});

test('the buffer numbers ticks in the same millisecond and skips ones with no price change', () => {
  const buffer = new TickBuffer(async () => 0);
  const row = tickRow(message, 'CONTROLH-2028', received)!;
  assert.equal(buffer.push(row), true);
  assert.equal(buffer.push({ ...row, volume: 1 }), false, 'volume alone is not a price change');
  assert.equal(buffer.push({ ...row, yesBid: 0.79 }), true);
  assert.equal(buffer.push({ ...row, yesBid: 0.79, ts: new Date(row.ts.getTime() + 1) }), false);
  assert.equal(buffer.push({ ...row, yesBid: 0.8, ts: new Date(row.ts.getTime() + 1) }), true);
  assert.equal(buffer.push({ ...row, marketTicker: 'CONTROLH-2028-R' }), true, 'each market has its own previous tick');
  assert.equal(buffer.push(null), false);
  assert.equal(buffer.size, 4);
});

test('a failed write is logged and kept for the next flush, never thrown', async () => {
  let fail = true;
  const written: TickRow[] = [];
  const buffer = new TickBuffer(async (rows) => {
    if (fail) throw new Error('database unreachable');
    written.push(...rows);
    return rows.length;
  }, { maxBatch: 2, maxQueue: 3 });
  const row = tickRow(message, 'CONTROLH-2028', received)!;
  buffer.push(row); // A full batch (2) would flush at once; one row waits for the timer.
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    assert.equal(await buffer.flush(), 0);
    assert.equal(buffer.size, 1);
    for (const bid of [0.1, 0.2, 0.3, 0.4]) buffer.push({ ...row, yesBid: bid });
    await new Promise((resolve) => setImmediate(resolve));
    // Queue capped at 3: the two oldest were dropped and counted.
    assert.equal(buffer.size, 3);
    assert.equal(buffer.dropped, 2);
    fail = false;
    assert.equal(await buffer.flush(), 3);
  } finally {
    console.error = original;
  }
  assert.deepEqual(written.map((tick) => tick.yesBid), [0.2, 0.3, 0.4]);
  assert.equal(buffer.size, 0);
  assert.ok(errors.length >= 2);
});

test('an amount too large for the database is left empty', () => {
  const row = tickRow({ ...message, volume_fp: '1000000000000000000', open_interest_fp: '999999999999999000.00', dollar_volume: 1e300 }, 'CONTROLH-2028', received)!;
  assert.deepEqual([row.volume, row.openInterest, row.dollarVolume], [null, 999999999999999000, null]);
});

test('the live feed queues a tick for every price change on a followed market, and nothing else', async () => {
  const { KalshiLiveFeed } = await import('./live-feed.js');
  const { followedEventMarkets } = await import('./catalog.js');
  const now = received.getTime();
  const written: TickRow[] = [];
  const ticks = new TickBuffer(async (rows) => { written.push(...rows); return rows.length; });
  const feed = new KalshiLiveFeed(null, async () => new Map(), ticks);
  feed.setCatalog(followedEventMarkets({
    event_ticker: 'CONTROLH-2028', title: '2028 U.S. House winner?',
    markets: [{ ticker: 'CONTROLH-2028-D', yes_sub_title: 'Democratic party', status: 'active', yes_bid_dollars: '0.7800', yes_ask_dollars: '0.8100' }],
  }), 0);

  feed.applyTicker(message, now + 1);
  feed.applyTicker({ ...message, volume_fp: '127100.00' }, now + 2); // Volume only: no new row.
  feed.applyTicker({ ...message, yes_ask_dollars: '0.8000', ts_ms: message.ts_ms + 5 }, now + 3);
  feed.applyTicker({ ...message, market_ticker: 'NOT-FOLLOWED' }, now + 4);
  assert.equal(await feed.flushTicks(), 2);
  assert.deepEqual(written.map((tick) => [tick.marketTicker, tick.eventTicker, tick.yesAsk, tick.receivedAt.getTime() - now]), [
    ['CONTROLH-2028-D', 'CONTROLH-2028', 0.81, 1],
    ['CONTROLH-2028-D', 'CONTROLH-2028', 0.8, 3],
  ]);
  // The board still moves as before.
  assert.equal(feed.snapshot().markets[0].pricePercent, 79);
  assert.equal(await new KalshiLiveFeed(null, async () => new Map(), null).flushTicks(), 0, 'KALSHI_TICKS_ENABLED off');
});
