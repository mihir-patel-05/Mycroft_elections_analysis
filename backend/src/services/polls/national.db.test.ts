import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { nationalReader, readNationalEnvironment } from './national.js';
import { getPrimaryPolls } from './primaries.js';
import { getRaceAverages, getRacePolls, PollsNotLoadedError } from './poll-read.js';
import { acceptPoll, listReviewQueue, PollReviewError, rejectPoll } from './poll-review.js';
import { REMOVED_FROM_SOURCE, syncPolls } from './poll-sync.js';
import { CANDIDATES, fakeVoteHubFetch, subjectPoll, votehubPoll } from './test-fixtures.js';
import { AVERAGE_SERIES, readVoteHubTrends, refreshVoteHubAverages } from './votehub-averages.js';
import { VoteHubClient } from './votehub-client.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_POLLS_DATABASE_URL');
const skip = !testDatabaseUrl;
const NOW = new Date('2026-12-21T12:00:00Z');
// A source and a series no real sync uses, so the tests never touch real rows.
const SOURCE = 'votehub-national-test';
const AVERAGES = 'votehub-averages-test';
const SERIES = 'test_approval';
let db: PollsPrismaClient;

const clear = async () => {
  await db.poll.deleteMany({ where: { source: SOURCE } });
  await db.pollSyncRun.deleteMany({ where: { source: { in: [SOURCE, AVERAGES] } } });
  await db.voteHubAverage.deleteMany({ where: { series: SERIES } });
};
before(() => { if (!skip) db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } }); });
beforeEach(async () => { if (!skip) await clear(); });
after(async () => {
  if (skip) return;
  await clear();
  await db.$disconnect();
});

const lists = (): Record<string, unknown[] | number> => ({
  'us-senator': [votehubPoll()],
  'us-representative': [votehubPoll({ id: 'h1', poll_type: 'us-representative', answers: [{ choice: 'Nobody Known', pct: 40 }, { choice: 'Someone Unknown', pct: 41 }] })],
  approval: [
    subjectPoll('a1', 'approval', 'Donald Trump', { Approve: 38, Disapprove: 60 }),
    subjectPoll('a2', 'approval', 'Donald Trump', { Approve: 40, Disapprove: 58 }),
    subjectPoll('a3', 'approval', 'Donald Trump', { Approve: 60, Disapprove: 38 }, { partisan: 'REP' }),
    subjectPoll('a4', 'approval', 'Congress', { Approve: 15, Disapprove: 78 }),
  ],
  favorability: [
    subjectPoll('f1', 'favorability', 'Donald Trump', { Favorable: 37, Unfavorable: 60 }),
    subjectPoll('f2', 'favorability', 'JD Vance', { Favorable: 39, Unfavorable: 53 }),
  ],
  'generic-ballot': [subjectPoll('g1', 'generic-ballot', '2026', { Dem: 53, Rep: 47 }, { start_date: '2026-11-01', end_date: '2026-11-02' })],
  'presidential-primary': [
    subjectPoll('p1', 'presidential-primary', '2028 Democratic', { 'Person A': 4, 'Person B': 21, 'Person C': 21, Undecided: 11 }),
    subjectPoll('p2', 'presidential-primary', '2028 Republican', { 'Person D': 30, 'Person E': 28 }),
    subjectPoll('p3', 'presidential-primary', '2028 New Hampshire Democratic', { 'Person A': 12, 'Person B': 10 }),
    subjectPoll('p4', 'presidential-primary', '2028 California Democratic', { 'Person A': 9, 'Person B': 31 }),
  ],
});
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const clientOf = (polls: Record<string, unknown[] | number>, averages: Record<string, unknown> = {}) =>
  new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: fakeVoteHubFetch(polls, undefined, averages) });
const sync = (polls: Record<string, unknown[] | number>, now = NOW) => syncPolls(db, clientOf(polls), CANDIDATES, { source: SOURCE, now, log: () => {} });
const row = (externalId: string) => db.poll.findUnique({ where: { source_externalId: { source: SOURCE, externalId } }, include: { answers: true } });

test('polls without a race are published with no race or office, and a second run changes nothing', { skip }, async () => {
  const first = await sync(lists());
  assert.deepEqual([first.status, first.fetched, first.inserted, first.needsReview], ['SUCCEEDED', 13, 13, 1]);
  const rows = await db.poll.findMany({ where: { source: SOURCE, office: null }, orderBy: { externalId: 'asc' } });
  assert.equal(rows.length, 11);
  assert.ok(rows.every((poll) => poll.status === 'PUBLISHED' && poll.raceCode === null && poll.district === null && poll.reviewReason === null));
  assert.deepEqual(rows.filter((poll) => poll.state).map((poll) => [poll.externalId, poll.state]), [['p3', 'NH'], ['p4', 'CA']]);
  assert.deepEqual(rows.filter((poll) => poll.partisan).map((poll) => [poll.externalId, poll.partisan, poll.isInternal]), [['a3', 'REP', true]]);

  const second = await sync(lists(), at(180));
  assert.deepEqual([second.inserted, second.updated, second.unchanged, second.removed], [0, 0, 13, 0]);
});

test('race reads, averages and the review queue never see them', { skip }, async () => {
  await sync(lists());
  const ohio = await getRacePolls(db, 'OH-SEN', { now: NOW, source: SOURCE });
  assert.equal(ohio.totalPolls, 1);
  const { averages } = await getRaceAverages(db, ['OH-SEN', 'NH-SEN', 'CA-SEN'], { now: NOW, source: SOURCE });
  assert.deepEqual([averages['NH-SEN'].status, averages['CA-SEN'].status], ['none', 'none']);
  const queue = await listReviewQueue(db, { limit: 50, source: SOURCE });
  assert.deepEqual(queue.polls.map((poll) => poll.externalId), ['h1']);

  // Nor can one be filed under a race by its ID.
  const approval = await row('a1');
  await assert.rejects(acceptPoll(db, approval!.id, { raceCode: 'OH-SEN', reviewer: 'tester' }), PollReviewError);
  assert.equal((await row('a1'))?.raceCode, null);
});

test('when the race polls fail and the others do not, race pages keep the time of their own last sync', { skip }, async () => {
  await sync(lists());
  const partial = await sync({ ...lists(), 'us-senator': 503, 'us-representative': 503 }, at(180));
  assert.equal(partial.status, 'PARTIAL');
  assert.equal((await getRacePolls(db, 'OH-SEN', { now: NOW, source: SOURCE })).source.lastSyncedAt, NOW.toISOString());
});

test('a national poll under a new ID, give or take rounding, updates the one we hold', { skip }, async () => {
  const polls = lists();
  await sync(polls);
  const before = await row('a1');
  const trump = (id: string, approve: number, disapprove: number, overrides = {}) => subjectPoll(id, 'approval', 'Donald Trump', { Approve: approve, Disapprove: disapprove }, { pollster: 'Pollster a1', ...overrides });
  polls.approval = [
    trump('n1', 38.4, 59.6),
    // Not the same poll: the shares are the other way round, another subject, another sample.
    trump('n2', 60, 38, { pollster: 'Pollster x' }),
    trump('n3', 38, 60, { subject: 'JD Vance' }),
    trump('n4', 38, 60, { sample_size: 999 }),
    ...(polls.approval as unknown[]).slice(1),
  ];
  const moved = await sync(polls, at(1));
  assert.deepEqual([moved.inserted, moved.updated, moved.removed], [3, 1, 0]);
  assert.equal((await row('n1'))?.id, before!.id);
  assert.equal(await row('a1'), null);
});

test('a poll that leaves VoteHub is hidden, and one an admin rejected stays rejected', { skip }, async () => {
  const polls = lists();
  await sync(polls);
  await rejectPoll(db, (await row('a1'))!.id, { reviewer: 'tester', now: NOW, replaces: 'PUBLISHED' });
  polls.approval = (polls.approval as unknown[]).slice(0, 3);
  const run = await sync(polls, at(1));
  assert.equal(run.removed, 1);
  assert.deepEqual([(await row('a4'))?.status, (await row('a4'))?.reviewReason], ['REJECTED', REMOVED_FROM_SOURCE]);
  assert.equal((await row('a1'))?.status, 'REJECTED');
  assert.equal((await readNationalEnvironment(db, { now: NOW, source: SOURCE })).approval.status, 'too_few');
});

test('the national environment is read from the database, and VoteHub is asked only before the first sync', { skip }, async () => {
  let asked = 0;
  const votehub = { getNewestPolls: async () => { asked++; throw new Error('VoteHub unreachable'); } };
  await assert.rejects(readNationalEnvironment(db, { now: NOW, source: SOURCE }), PollsNotLoadedError);
  await assert.rejects(nationalReader(db, votehub, { now: () => NOW.getTime(), source: SOURCE })(), /VoteHub unreachable/);
  assert.equal(asked, 3);

  await sync(lists());
  const env = await nationalReader(db, votehub, { now: () => at(60).getTime(), source: SOURCE })();
  assert.equal(asked, 3);
  assert.deepEqual([env.method, env.asOf, env.fetchedAt], ['polls-avg-v1', '2026-12-21', NOW.toISOString()]);
  // The party-sponsored poll is listed and not averaged; Congress is another subject.
  assert.deepEqual([env.approval.status, env.approval.approve, env.approval.disapprove, env.approval.net, env.approval.pollsterCount], ['average', 39, 59, -20, 2]);
  assert.deepEqual(env.approval.recent.map((poll) => [poll.pollster, poll.partisan, poll.inAverage]), [['Pollster a1', null, true], ['Pollster a2', null, true], ['Pollster a3', 'REP', false]]);
  assert.deepEqual(env.favorability.map((series) => [series.subject, series.status, series.net]), [['Donald Trump', 'too_few', null], ['JD Vance', 'too_few', null]]);
  assert.deepEqual([env.genericBallot.status, env.genericBallot.margin, env.genericBallot.newestEndDate], ['stale', null, '2026-11-02']);
});

test('primary polls are listed by party and place, highest answer first, with no average', { skip }, async () => {
  await assert.rejects(getPrimaryPolls(db, { source: SOURCE }), PollsNotLoadedError);
  const polls = lists();
  (polls['presidential-primary'] as unknown[]).push(
    ...Array.from({ length: 12 }, (_, index) => subjectPoll(`many${index}`, 'presidential-primary', '2028 Republican', { 'Person D': 31, 'Person E': 27 }, { sample_size: 500 + index, start_date: null, end_date: `2026-11-${10 + index}` })),
    subjectPoll('old', 'presidential-primary', '2024 Republican', { 'Person D': 50, 'Person E': 20 }, { start_date: null, end_date: '2025-01-05' }),
  );
  await sync(polls);
  const data = await getPrimaryPolls(db, { source: SOURCE });
  assert.deepEqual(Object.keys(data).sort(), ['attribution', 'cycle', 'series', 'syncedAt']);
  assert.deepEqual([data.cycle, data.syncedAt], [2028, NOW.toISOString()]);
  assert.deepEqual(data.series.map((series) => [series.party, series.state, series.total, series.polls.length]), [['D', null, 1, 1], ['R', null, 13, 10], ['D', 'CA', 1, 1], ['D', 'NH', 1, 1]]);
  const [national] = data.series[0].polls;
  assert.deepEqual(Object.keys(national).sort(), ['answers', 'endDate', 'id', 'partisan', 'pollster', 'population', 'sampleSize', 'startDate', 'url']);
  assert.deepEqual(national.answers.map((answer) => answer.choice), ['Person B', 'Person C', 'Undecided', 'Person A']);
  assert.deepEqual(data.series[1].polls.slice(0, 2).map((poll) => poll.endDate), ['2026-12-14', '2026-11-21']);
  assert.match(data.attribution.text, /VoteHub/);
});

test("VoteHub's averages are stored once a day is over, only added to, and kept when the endpoint fails", { skip }, async () => {
  const day = (approve: number, disapprove: number) => ({ approve: { average: approve, lower: approve - 5, upper: approve + 5 }, disapprove: { average: disapprove } });
  const series: Record<string, unknown> = { '2025-01-21': day(56, 39), '2026-12-20': day(36.9, 60.8), '2026-12-21': day(36, 61) };
  const refresh = (now: Date, averages: Record<string, unknown>) => refreshVoteHubAverages(db, clientOf({}, averages), { now, source: AVERAGES, series: [SERIES], log: () => {} });
  const trends = () => readVoteHubTrends(db, [{ key: SERIES, measure: 'approval', subject: 'Donald Trump', first: 'approve', second: 'disapprove' }]);

  await assert.rejects(trends(), PollsNotLoadedError);
  const first = await refresh(NOW, { [SERIES]: series });
  // Today is still moving, so it waits.
  assert.deepEqual([first?.status, first?.inserted], ['SUCCEEDED', 4]);
  assert.equal(await refresh(at(180), { [SERIES]: series }), null, 'once a day');

  // A day we hold stays as first read; the day that ended is added.
  const tomorrow = at(24 * 60);
  const next = await refresh(tomorrow, { [SERIES]: { ...series, '2026-12-20': day(30, 65), '2026-12-22': day(35, 62) } });
  assert.equal(next?.inserted, 2);
  const read = await trends();
  assert.equal(read.calculatedBy, 'VoteHub');
  assert.deepEqual(read.series[0].points, [['2025-01-21', 56, 39], ['2026-12-20', 36.9, 60.8], ['2026-12-21', 36, 61]]);

  const failed = await refresh(at(48 * 60), {});
  assert.equal(failed?.status, 'FAILED');
  assert.deepEqual((await trends()).series, read.series);
  assert.equal(AVERAGE_SERIES.length, 6);
});
