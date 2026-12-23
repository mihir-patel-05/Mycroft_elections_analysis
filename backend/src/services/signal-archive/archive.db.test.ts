import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { syncPolls } from '../polls/poll-sync.js';
import { CANDIDATES, fakeVoteHubFetch, subjectPoll, votehubPoll } from '../polls/test-fixtures.js';
import { VoteHubClient } from '../polls/votehub-client.js';
import { runSignalArchive, type PriceInput } from './archive.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const testPollsUrl = testDatabase('TEST_POLLS_DATABASE_URL');
const skip = !testDatabaseUrl || !testPollsUrl;
// Days in 2094 and a poll source of its own, so the test never reads or removes real rows.
const NOW = new Date('2094-01-12T17:05:00Z');
const FROM = new Date('2094-01-01T00:00:00Z');
const SOURCE = 'votehub-archive-test';
let db: PrismaClient;
let pollsDb: PollsPrismaClient;

const clear = async () => {
  await db.signalArchive.deleteMany({ where: { day: { gte: FROM } } });
  await pollsDb.poll.deleteMany({ where: { source: SOURCE } });
  await pollsDb.pollSyncRun.deleteMany({ where: { source: SOURCE } });
};

before(async () => {
  if (skip) return;
  db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  pollsDb = new PollsPrismaClient({ datasources: { db: { url: testPollsUrl } } });
  await clear();
  const ended = { start_date: '2094-01-08', end_date: '2094-01-10' };
  const polls = {
    'us-senator': [
      votehubPoll({ id: 'arch-a', pollster: 'Emerson College', start_date: '2094-01-08', end_date: '2094-01-10', answers: [{ choice: 'Brown', pct: 47 }, { choice: 'Husted', pct: 49 }] }),
      votehubPoll({ id: 'arch-b', pollster: 'Siena', start_date: '2094-01-08', end_date: '2094-01-10', answers: [{ choice: 'Brown', pct: 49 }, { choice: 'Husted', pct: 47 }] }),
      // One pollster only: shown on the site, but not an average, so not archived.
      votehubPoll({ id: 'arch-c', subject: 'Nebraska Senate', pollster: 'Siena', start_date: '2094-01-08', end_date: '2094-01-10', answers: [{ choice: 'Osborn', pct: 47 }, { choice: 'Ricketts', pct: 49 }] }),
    ],
    'us-representative': [],
    approval: [
      subjectPoll('arch-1', 'approval', 'Donald Trump', { Approve: 38, Disapprove: 60 }, ended),
      subjectPoll('arch-2', 'approval', 'Donald Trump', { Approve: 40, Disapprove: 58 }, ended),
    ],
    favorability: [
      subjectPoll('arch-3', 'favorability', 'JD Vance', { Favorable: 40, Unfavorable: 40 }, ended),
      subjectPoll('arch-4', 'favorability', 'JD Vance', { Favorable: 42, Unfavorable: 42 }, ended),
      // One pollster: no average, so no row.
      subjectPoll('arch-5', 'favorability', 'Donald Trump', { Favorable: 37, Unfavorable: 60 }, ended),
    ],
    'generic-ballot': [subjectPoll('arch-6', 'generic-ballot', '2026', { Dem: 53, Rep: 47 }, { start_date: '2093-01-01', end_date: '2093-01-02' })],
    // Never averaged, so never archived.
    'presidential-primary': [
      subjectPoll('arch-7', 'presidential-primary', '2028 Democratic', { 'Person A': 20, 'Person B': 21 }, ended),
      subjectPoll('arch-8', 'presidential-primary', '2028 Democratic', { 'Person A': 22, 'Person B': 23 }, ended),
    ],
  };
  const client = new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: fakeVoteHubFetch(polls) });
  await syncPolls(pollsDb, client, CANDIDATES, { source: SOURCE, now: NOW, log: () => {} });
});

after(async () => {
  if (skip) return;
  await clear();
  await db.$disconnect();
  await pollsDb.$disconnect();
});

const price = (ticker: string, race: string, last: string): PriceInput => ({
  market: { ticker, eventTicker: ticker.replace(/-[^-]+$/, ''), race, outcome: ticker.slice(-1), party: null }, last, updatedAt: NOW.toISOString(),
});

test('one row per race, signal and day; a second run that day adds only what is missing', { skip }, async () => {
  const inputs = [price('ZZTEST-CONTROLH-2094-D', 'ZZTEST-US-HOUSE', '0.7800'), price('ZZTEST-CONTROLH-2094-R', 'ZZTEST-US-HOUSE', '0.2000')];
  const feed = { status: 'live', priceInputs: () => inputs };
  const first = await runSignalArchive({ db, feed, pollsDb, now: NOW, pollSource: SOURCE });
  assert.deepEqual(first, { day: '2094-01-12', kalshi: 2, polls: 2, national: 2, written: 6, skipped: [] });

  const rows = await db.signalArchive.findMany({ where: { day: { gte: FROM } }, orderBy: [{ raceKey: 'asc' }, { signal: 'asc' }] });
  assert.deepEqual(rows.map((row) => [row.raceKey, row.signal, row.day.toISOString().slice(0, 10), row.value.toNumber(), row.unit, row.source]), [
    ['OH-SEN', 'polls-avg-v1:S6OH00001', '2094-01-12', 48, 'pct', 'votehub'],
    ['OH-SEN', 'polls-avg-v1:S6OH00002', '2094-01-12', 48, 'pct', 'votehub'],
    ['US-NATIONAL', 'polls-avg-v1:approval:donald-trump', '2094-01-12', -20, 'pts', 'votehub'],
    // Even is a real value, not a missing one.
    ['US-NATIONAL', 'polls-avg-v1:favorability:jd-vance', '2094-01-12', 0, 'pts', 'votehub'],
    ['ZZTEST-US-HOUSE', 'kalshi:ZZTEST-CONTROLH-2094-D', '2094-01-12', 0.78, 'usd', 'kalshi'],
    ['ZZTEST-US-HOUSE', 'kalshi:ZZTEST-CONTROLH-2094-R', '2094-01-12', 0.2, 'usd', 'kalshi'],
  ]);
  assert.deepEqual(rows[2].detail, { subject: 'Donald Trump', approve: 39, disapprove: 59, pollsterCount: 2, newestEndDate: '2094-01-10', windowDays: 30, asOf: '2094-01-12' });
  assert.equal(rows[0].capturedAt.toISOString(), NOW.toISOString());

  // Later the same day: prices moved and a market was added. The day's first values stay; only the new market is added.
  inputs[0] = price('ZZTEST-CONTROLH-2094-D', 'ZZTEST-US-HOUSE', '0.9000');
  inputs.push(price('ZZTEST-PRES-2094-D', 'ZZTEST-US-PRES', '0.6000'));
  const later = await runSignalArchive({ db, feed, pollsDb, now: new Date(NOW.getTime() + 3 * 3_600_000), pollSource: SOURCE });
  assert.deepEqual([later.day, later.written], ['2094-01-12', 1]);
  const house = await db.signalArchive.findUnique({ where: { raceKey_signal_day: { raceKey: 'ZZTEST-US-HOUSE', signal: 'kalshi:ZZTEST-CONTROLH-2094-D', day: new Date('2094-01-12') } } });
  assert.equal(house?.value.toNumber(), 0.78);

  // The next New York day is a new row for every signal.
  const next = await runSignalArchive({ db, feed, pollsDb, now: new Date('2094-01-13T17:05:00Z'), pollSource: SOURCE });
  assert.deepEqual([next.day, next.written], ['2094-01-13', 7]);
});
