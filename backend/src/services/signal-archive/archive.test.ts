import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PollAverage } from '../polls/average.js';
import { kalshiRows, newYorkDay, newYorkHour, pollRows, runSignalArchive, type ArchiveRow, type PriceInput } from './archive.js';

const at = new Date('2026-12-22T17:05:00Z');
const input = (ticker: string, race: string, prices: Partial<PriceInput>): PriceInput => ({
  market: { ticker, eventTicker: ticker.replace(/-[^-]+$/, ''), race, outcome: ticker.split('-').pop()!, party: null },
  updatedAt: '2026-12-22T16:59:00.000Z',
  ...prices,
});

test('the day is New York\'s calendar date, through midnight and daylight saving', () => {
  assert.equal(newYorkDay(new Date('2026-12-22T04:59:00Z')), '2026-12-21', '11:59 PM EST');
  assert.equal(newYorkDay(new Date('2026-12-22T05:00:00Z')), '2026-12-22', 'midnight EST');
  assert.equal(newYorkDay(new Date('2027-07-04T03:59:00Z')), '2027-07-03', '11:59 PM EDT');
  assert.equal(newYorkDay(new Date('2027-07-04T04:00:00Z')), '2027-07-04', 'midnight EDT');
  assert.equal(newYorkHour(new Date('2026-12-22T17:05:00Z')), 12);
  assert.equal(newYorkHour(new Date('2027-07-04T16:05:00Z')), 12);
  assert.equal(newYorkHour(new Date('2026-12-22T05:00:00Z')), 0);
});

test('a priced market is one row in dollars; an unpriced one has none, never 0', () => {
  const rows = kalshiRows([
    input('CONTROLH-2028-D', 'US-HOUSE-2028', { bid: '0.7800', ask: '0.8100', last: '0.7800' }),
    input('KXPOPVOTE-28-R', 'US-POPVOTE-2028', { bid: '0', ask: '1.0000', last: '0.2300' }),
    input('KXPRESPERSON-28-ZZZZ', 'US-PRES-PERSON-2028', {}),
  ], '2026-12-22', at);
  assert.deepEqual(rows.map((row) => [row.raceKey, row.signal, row.value, row.unit, row.source, row.day.toISOString()]), [
    ['US-HOUSE-2028', 'kalshi:CONTROLH-2028-D', 0.795, 'usd', 'kalshi', '2026-12-22T00:00:00.000Z'],
    ['US-POPVOTE-2028', 'kalshi:KXPOPVOTE-28-R', 0.23, 'usd', 'kalshi', '2026-12-22T00:00:00.000Z'],
  ]);
  assert.deepEqual(rows[0].detail, { eventTicker: 'CONTROLH-2028', outcome: 'D', party: null, priceType: 'MIDPOINT', yesBid: 0.78, yesAsk: 0.81, priceUpdatedAt: '2026-12-22T16:59:00.000Z' });
  assert.deepEqual([rows[1].detail.priceType, rows[1].detail.yesBid, rows[1].detail.yesAsk], ['LAST_TRADE', null, null]);
});

const average = (status: PollAverage['status'], candidates: PollAverage['candidates'] = []): PollAverage => ({
  status, method: 'polls-avg-v1', windowDays: 30, asOf: '2026-12-22', pollIds: [], pollsterCount: candidates.length ? 2 : 0,
  newestEndDate: '2026-12-20', candidates, leaderKey: null, margin: null,
});

test('only a real average is archived, one row per candidate in percent', () => {
  const rows = pollRows({
    'OH-SEN': average('average', [
      { key: 'S6OH00001', name: 'Brown', party: 'DEM', candidateFecId: 'S6OH00001', pct: 48.4, polls: 2 },
      { key: 'name:husted', name: 'Husted', party: 'REP', candidateFecId: null, pct: 47.9, polls: 2 },
    ]),
    'TX-SEN': average('too_few'),
    'PA-07': average('stale'),
    'GA-SEN': average('none'),
  }, '2026-12-22', at);
  assert.deepEqual(rows.map((row) => [row.raceKey, row.signal, row.value, row.unit, row.source]), [
    ['OH-SEN', 'polls-avg-v1:S6OH00001', 48.4, 'pct', 'votehub'],
    ['OH-SEN', 'polls-avg-v1:name:husted', 47.9, 'pct', 'votehub'],
  ]);
  assert.equal(rows[0].detail.pollsterCount, 2);
});

test('a feed that is not live and a missing polls database are skipped and named, not thrown', async () => {
  const written: ArchiveRow[][] = [];
  const db = { signalArchive: { createMany: async ({ data }: { data: ArchiveRow[] }) => { written.push(data); return { count: data.length }; } } };
  const feed = { status: 'degraded', priceInputs: () => [input('CONTROLH-2028-D', 'US-HOUSE-2028', { last: '0.7800' })] };
  const run = await runSignalArchive({ db: db as never, feed, pollsDb: null, now: at });
  assert.deepEqual(run, {
    day: '2026-12-22', kalshi: 0, polls: 0, national: 0, written: 0,
    skipped: ['Kalshi: the feed is degraded, so its prices may be stale', 'Polls: POLLS_DATABASE_URL is not set'],
  });
  feed.status = 'live';
  const live = await runSignalArchive({ db: db as never, feed, pollsDb: null, now: at });
  assert.deepEqual([live.kalshi, live.written], [1, 1]);
  assert.equal(written.at(-1)![0].signal, 'kalshi:CONTROLH-2028-D');
});
