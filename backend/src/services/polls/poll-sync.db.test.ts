import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { acquirePollsLease, releasePollsLease } from './run-poll-sync.js';
import { REMOVED_FROM_SOURCE, syncPolls } from './poll-sync.js';
import { CANDIDATES, fakeVoteHubFetch, votehubPoll } from './test-fixtures.js';
import { refreshVoteHubAverages } from './votehub-averages.js';
import { RACE_POLL_TYPES, VoteHubClient } from './votehub-client.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_POLLS_DATABASE_URL');
// A source no real sync uses, so the test never touches real rows.
const SOURCE = 'votehub-test';
const NOW = new Date('2026-10-28T12:00:00Z');

const house = (id: string, overrides: Record<string, unknown> = {}) => votehubPoll({
  id,
  poll_type: 'us-representative',
  subject: 'PA-07',
  pollster: 'Muhlenberg College',
  answers: [{ choice: 'Ryan Mackenzie', pct: 46 }, { choice: 'Lamont Crosswell', pct: 47 }],
  ...overrides,
});

test('poll sync inserts, re-runs cheaply, applies changes, keeps reviews, and hides removed polls', { skip: !testDatabaseUrl }, async () => {
  const db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const routes = {
    polls: {
      'us-senator': [
        votehubPoll(),
        votehubPoll({ id: 'vh-primary', answers: [{ choice: 'Paxton', pct: 44 }, { choice: 'Cornyn', pct: 41 }] }),
        votehubPoll({ id: 'vh-old', end_date: '2024-10-01', start_date: '2024-09-28' }),
      ],
      'us-representative': [house('vh-2001'), house('vh-2002', { pollster: 'Franklin & Marshall' })],
    } as Record<string, unknown[] | number>,
  };
  const client = () => new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: fakeVoteHubFetch(routes.polls) });
  const sync = (now = NOW) => syncPolls(db, client(), CANDIDATES, { source: SOURCE, pollTypes: RACE_POLL_TYPES, now, log: () => {} });
  const row = (externalId: string) => db.poll.findUniqueOrThrow({ where: { source_externalId: { source: SOURCE, externalId } }, include: { answers: { orderBy: { sortOrder: 'asc' } } } });

  try {
    await db.poll.deleteMany({ where: { source: SOURCE } });
    await db.pollSyncRun.deleteMany({ where: { source: SOURCE } });

    const first = await sync();
    assert.equal(first.status, 'SUCCEEDED');
    assert.deepEqual(first.pollTypes.map((type) => type.pollType), ['us-senator', 'us-representative']);
    assert.deepEqual([first.fetched, first.inserted, first.skipped, first.needsReview], [5, 4, 1, 1]);
    const ohio = await row('vh-1001');
    assert.equal(ohio.raceCode, 'OH-SEN');
    assert.equal(ohio.status, 'PUBLISHED');
    assert.deepEqual(ohio.answers.map((answer) => [answer.choice, answer.pct.toNumber(), answer.party, answer.candidateFecId]), [
      ['Brown', 47, 'DEM', 'S6OH00001'],
      ['Husted', 48, 'REP', 'S6OH00002'],
      ['Undecided', 5, null, null],
    ]);
    assert.equal((ohio.raw as { pollster?: string }).pollster, 'Emerson College');
    const primary = await row('vh-primary');
    assert.deepEqual([primary.status, primary.reviewReason, primary.raceCode], ['NEEDS_REVIEW', 'likely_primary', 'TX-SEN']);
    assert.equal((await row('vh-2001')).raceCode, 'PA-07');

    // A second run writes nothing but last_seen_at.
    const later = new Date(NOW.getTime() + 3 * 60 * 60 * 1000);
    const second = await sync(later);
    assert.deepEqual([second.inserted, second.updated, second.unchanged, second.needsReview], [0, 0, 4, 0]);
    assert.equal((await row('vh-1001')).lastSeenAt.toISOString(), later.toISOString());

    // An admin accepts the primary poll; a later sync must not undo that.
    await db.poll.update({ where: { id: primary.id }, data: { status: 'PUBLISHED', reviewReason: null, reviewedAt: later, reviewedBy: 'admin@example.com' } });

    // New numbers rewrite the row and its answers; a poll that disappears is hidden.
    routes.polls['us-senator'] = [
      votehubPoll({ answers: [{ choice: 'Brown', pct: 48 }, { choice: 'Husted', pct: 47 }] }),
      votehubPoll({ id: 'vh-primary', answers: [{ choice: 'Paxton', pct: 45 }, { choice: 'Cornyn', pct: 40 }] }),
    ];
    routes.polls['us-representative'] = [house('vh-2001')];
    const third = await sync(new Date(later.getTime() + 3 * 60 * 60 * 1000));
    assert.deepEqual([third.updated, third.unchanged, third.removed], [2, 1, 1]);
    assert.deepEqual((await row('vh-1001')).answers.map((answer) => answer.pct.toNumber()), [48, 47]);
    const reviewed = await row('vh-primary');
    assert.deepEqual([reviewed.status, reviewed.reviewedBy], ['PUBLISHED', 'admin@example.com']);
    assert.deepEqual(reviewed.answers.map((answer) => answer.pct.toNumber()), [45, 40]);
    const gone = await row('vh-2002');
    assert.deepEqual([gone.status, gone.reviewReason], ['REJECTED', REMOVED_FROM_SOURCE]);

    // It is restored when it comes back. A failing type makes the run PARTIAL and keeps that type's rows.
    routes.polls['us-representative'] = [house('vh-2001'), house('vh-2002', { pollster: 'Franklin & Marshall' })];
    routes.polls['us-senator'] = 503;
    const fourth = await sync(new Date(later.getTime() + 6 * 60 * 60 * 1000));
    assert.equal(fourth.status, 'PARTIAL');
    assert.equal((await row('vh-2002')).status, 'PUBLISHED');
    assert.equal((await row('vh-1001')).status, 'PUBLISHED');
    const lastRun = await db.pollSyncRun.findUniqueOrThrow({ where: { id: fourth.runId } });
    assert.equal(lastRun.status, 'PARTIAL');
    assert.match(lastRun.errorSummary ?? '', /us-senator: VoteHub API 503/);

    // A truncated response doesn't hide polls: one of two came back.
    routes.polls['us-senator'] = [votehubPoll({ answers: [{ choice: 'Brown', pct: 48 }, { choice: 'Husted', pct: 47 }] })];
    routes.polls['us-representative'] = [];
    const fifth = await sync(new Date(later.getTime() + 9 * 60 * 60 * 1000));
    assert.equal(fifth.removed, 0);
    assert.equal((await row('vh-2001')).status, 'PUBLISHED');

    // VoteHub answers a name it doesn't know with an empty list, so an empty type is a failure.
    assert.equal(fifth.status, 'PARTIAL');
    assert.match(fifth.pollTypes[1].error ?? '', /no polls/);
  } finally {
    await db.poll.deleteMany({ where: { source: SOURCE } });
    await db.pollSyncRun.deleteMany({ where: { source: SOURCE } });
    await db.$disconnect();
  }
});

test('a list that comes back well short hides nothing; a few missing polls are hidden', { skip: !testDatabaseUrl }, async () => {
  const source = 'votehub-test-short';
  const db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const all = Array.from({ length: 30 }, (_, index) => votehubPoll({ id: `short-${index}`, pollster: `Pollster ${index}`, sample_size: 500 + index }));
  const sync = (count: number, hours: number) => syncPolls(db, new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: fakeVoteHubFetch({ 'us-senator': all.slice(0, count) }) }), CANDIDATES, {
    source, pollTypes: ['us-senator'], now: new Date(NOW.getTime() + hours * 60 * 60 * 1000), log: () => {},
  });
  const published = () => db.poll.count({ where: { source, status: 'PUBLISHED' } });
  try {
    await db.poll.deleteMany({ where: { source } });
    await sync(30, 0);
    assert.equal(await published(), 30);
    // 80% came back: more than half, and still too many missing at once.
    const short = await sync(24, 3);
    assert.deepEqual([short.status, short.removed, await published()], ['SUCCEEDED', 0, 30]);
    assert.match((await db.pollSyncRun.findUniqueOrThrow({ where: { id: short.runId } })).errorSummary ?? '', /6 of 30 stored polls are missing/);
    const few = await sync(27, 6);
    assert.deepEqual([few.removed, await published()], [3, 27]);
  } finally {
    await db.poll.deleteMany({ where: { source } });
    await db.pollSyncRun.deleteMany({ where: { source } });
    await db.$disconnect();
  }
});

test('a poll we hold under another ID updates that row instead of being listed twice', { skip: !testDatabaseUrl }, async () => {
  const source = 'votehub-test-ids';
  const db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const polls: Record<string, unknown[]> = {
    'us-senator': [votehubPoll(), votehubPoll({ id: 'vh-fake', pollster: 'Nobody Research', sample_size: 640 }), votehubPoll({ id: 'vh-unsized', sample_size: null })],
    'us-representative': [house('vh-2001')],
  };
  const sync = (now: Date) => syncPolls(db, new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: fakeVoteHubFetch(polls) }), CANDIDATES, { source, pollTypes: RACE_POLL_TYPES, now, log: () => {} });
  const row = (externalId: string) => db.poll.findUnique({ where: { source_externalId: { source, externalId } }, include: { answers: true } });
  try {
    await db.poll.deleteMany({ where: { source } });
    await db.pollSyncRun.deleteMany({ where: { source } });
    assert.equal((await sync(NOW)).inserted, 4);
    const ohio = await row('vh-1001');
    const fake = await row('vh-fake');
    await db.poll.update({ where: { id: fake!.id }, data: { status: 'REJECTED', reviewReason: 'fake', reviewedAt: NOW, reviewedBy: 'admin@example.com' } });

    polls['us-senator'] = [
      votehubPoll({ id: 'new-1001', pollster: 'Emerson College Polling' }),
      votehubPoll({ id: 'new-fake', pollster: 'Nobody Research', sample_size: 640 }),
      // Not the same poll: one share differs, and one has no sample size to compare.
      votehubPoll({ id: 'new-other', answers: [{ choice: 'Brown', pct: 49 }, { choice: 'Husted', pct: 46 }] }),
      votehubPoll({ id: 'new-unsized', sample_size: null }),
    ];
    const moved = await sync(new Date(NOW.getTime() + 60_000));
    assert.deepEqual([moved.inserted, moved.updated, moved.unchanged], [2, 2, 1]);
    assert.equal((await row('new-1001'))?.id, ohio!.id);
    assert.equal((await row('new-1001'))?.pollster, 'Emerson College Polling');
    assert.equal(await row('vh-1001'), null);
    // An admin's rejection follows the poll to its new ID.
    const stillRejected = await row('new-fake');
    assert.deepEqual([stillRejected?.id, stillRejected?.status, stillRejected?.reviewedBy], [fake!.id, 'REJECTED', 'admin@example.com']);

    // The next run finds them by ID and writes nothing.
    const settled = await sync(new Date(NOW.getTime() + 120_000));
    assert.deepEqual([settled.inserted, settled.updated, settled.unchanged], [0, 0, 5]);
  } finally {
    await db.poll.deleteMany({ where: { source } });
    await db.pollSyncRun.deleteMany({ where: { source } });
    await db.$disconnect();
  }
});

test('a rounded copy of a poll we hold is the same poll; another matchup in the same survey is not', { skip: !testDatabaseUrl }, async () => {
  const db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const source = 'votehub-test-rounding';
  const senate = (id: string, answers: Array<{ choice: string; pct: number }>) => votehubPoll({ id, answers });
  const sync = (polls: unknown[], now: Date) => syncPolls(
    db,
    new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: fakeVoteHubFetch({ 'us-senator': polls, 'us-representative': [house('vh-h')] }) }),
    CANDIDATES,
    { source, pollTypes: RACE_POLL_TYPES, now, log: () => {} },
  );
  try {
    await db.poll.deleteMany({ where: { source } });
    await sync([senate('old-1', [{ choice: 'Brown', pct: 45.2 }, { choice: 'Husted', pct: 44.8 }])], NOW);
    // The same survey again, rounded, and a second pairing it asked about that happens to have the same shares.
    const run = await sync([
      senate('new-2', [{ choice: 'Brown', pct: 45.2 }, { choice: 'Ramaswamy', pct: 44.8 }]),
      senate('new-1', [{ choice: 'Brown', pct: 45 }, { choice: 'Husted', pct: 45 }]),
    ], new Date(NOW.getTime() + 60_000));
    assert.deepEqual([run.inserted, run.updated], [1, 1]);
    const ids = (await db.poll.findMany({ where: { source, pollType: 'us-senator' }, select: { externalId: true, status: true } })).sort((a, b) => a.externalId.localeCompare(b.externalId));
    assert.deepEqual(ids, [{ externalId: 'new-1', status: 'PUBLISHED' }, { externalId: 'new-2', status: 'PUBLISHED' }]);
  } finally {
    await db.poll.deleteMany({ where: { source } });
    await db.pollSyncRun.deleteMany({ where: { source } });
    await db.$disconnect();
  }
});

test('the polls lease admits one holder at a time', { skip: !testDatabaseUrl }, async () => {
  const db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const name = 'polls-lease-test';
  try {
    const token = await acquirePollsLease(db, name, 60_000);
    assert.ok(token);
    assert.equal(await acquirePollsLease(db, name, 60_000), null);
    await releasePollsLease(db, name, token);
    const again = await acquirePollsLease(db, name, 60_000);
    assert.ok(again);
    await releasePollsLease(db, name, again);
  } finally {
    await db.pollSyncLease.deleteMany({ where: { name } });
    await db.$disconnect();
  }
});

test('a failed read names the host it asked, never the login or key in that address', { skip: !testDatabaseUrl }, async () => {
  const source = 'votehub-test-address';
  const db = new PollsPrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const lines: string[] = [];
  const client = new VoteHubClient({ baseUrl: 'https://made-up-user:made-up-login@polls.example/v1?token=made-up-token', retries: 0, minIntervalMs: 0, fetchImpl: async () => new Response('no', { status: 404 }) });
  const log = (line: string) => { lines.push(line); };
  try {
    const stats = await syncPolls(db, client, CANDIDATES, { source, pollTypes: ['us-senator'], now: NOW, log });
    const averages = await refreshVoteHubAverages(db, client, { source, series: ['approval'], now: NOW, log });
    assert.deepEqual([stats.status, averages?.status], ['FAILED', 'FAILED']);
    assert.equal(lines.length, 2);
    for (const line of [...lines, stats.pollTypes[0].error, averages?.series[0].error]) {
      assert.match(line ?? '', /VoteHub API 404 for https:\/\/\[redacted\]@polls\.example/);
      assert.doesNotMatch(line ?? '', /made-up/);
    }
  } finally {
    await db.pollSyncRun.deleteMany({ where: { source } });
    await db.$disconnect();
  }
});
