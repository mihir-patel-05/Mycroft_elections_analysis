import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildNationalEnvironment, LastGoodCache, NATIONAL_CACHE_MS, nationalReader, parseNationalPoll } from './national.js';
import { samplePolls } from './test-fixtures.js';

const NOW = new Date('2026-10-31T12:00:00Z');
let next = 0;
const approval = (pollster: string, endDate: string, approve: number, disapprove: number, extra: Record<string, unknown> = {}) => ({
  id: `a${++next}`,
  poll_type: 'approval',
  subject: 'Donald Trump',
  pollster,
  start_date: endDate,
  end_date: endDate,
  sample_size: 1000,
  population: 'rv',
  partisan: null,
  answers: [{ choice: 'Approve', pct: approve }, { choice: 'Disapprove', pct: disapprove }, { choice: 'Not Sure', pct: 100 - approve - disapprove }],
  ...extra,
});
const ballot = (pollster: string, endDate: string, dem: number, rep: number, extra: Record<string, unknown> = {}) => ({
  id: `g${++next}`,
  poll_type: 'generic-ballot',
  subject: '2026',
  pollster,
  end_date: endDate,
  sample_size: 1000,
  population: 'lv',
  answers: [{ choice: 'Dem', pct: dem }, { choice: 'Rep', pct: rep }],
  ...extra,
});

const favorability = (pollster: string, subject: string, endDate: string, favorable: number, unfavorable: number) => ({
  ...approval(pollster, endDate, 0, 0), poll_type: 'favorability', subject, answers: [{ choice: 'Favorable', pct: favorable }, { choice: 'Unfavorable', pct: unfavorable }],
});

test('national poll records are read, and other subjects and broken records are skipped', () => {
  const poll = parseNationalPoll(approval('Pew Research Center', '2026-10-04', 30, 68, { population: 'a', url: 'https://example.org/pew' }), 'Donald Trump');
  assert.equal(poll?.population, 'A');
  assert.equal(poll?.answers.length, 3);
  assert.equal(poll?.url, 'https://example.org/pew');
  assert.equal(parseNationalPoll(approval('Pew', '2026-10-04', 30, 68, { subject: 'Congress' }), 'Donald Trump'), null);
  assert.equal(parseNationalPoll(approval('Pew', 'soon', 30, 68), 'Donald Trump'), null);
  assert.equal(parseNationalPoll({ ...approval('Pew', '2026-10-04', 30, 68), answers: [{ choice: 'Approve', pct: 130 }] }, 'Donald Trump'), null);
  assert.equal(parseNationalPoll(approval('Pew', '2026-10-04', 30, 68, { partisan: 'REP' }), 'Donald Trump')?.partisan, 'REP');
});

test('approval and the generic ballot are averaged, with net approval and the Democratic margin', () => {
  const env = buildNationalEnvironment({
    approval: [
      approval('RMG Research', '2026-10-28', 44, 54),
      approval('YouGov', '2026-10-27', 40, 56),
      // Older poll from the same firm: replaced by its newest.
      approval('YouGov', '2026-10-20', 30, 60),
      // A party-sponsored poll is listed, never averaged.
      approval('Partisan Co', '2026-10-29', 60, 38, { partisan: 'REP' }),
      approval('Congress poll', '2026-10-29', 20, 70, { subject: 'Congress' }),
    ],
    favorability: [
      favorability('Pew', 'Donald Trump', '2026-10-25', 36, 60), favorability('YouGov', 'Donald Trump', '2026-10-25', 38, 58),
      favorability('Pew', 'JD Vance', '2026-10-25', 39, 53),
    ],
    genericBallot: [ballot('Pew', '2026-10-25', 46, 42), ballot('Emerson', '2026-10-26', 48, 46)],
  }, NOW);

  assert.equal(env.asOf, '2026-10-31');
  assert.equal(env.approval.status, 'average');
  assert.equal(env.approval.pollsterCount, 2);
  assert.ok(env.approval.approve! > 40 && env.approval.approve! < 44);
  assert.equal(env.approval.net, Math.round((env.approval.approve! - env.approval.disapprove!) * 10) / 10);
  assert.equal(env.approval.recent[0].pollster, 'Partisan Co');
  assert.equal(env.approval.recent[0].inAverage, false);
  assert.equal(env.approval.recent.find((poll) => poll.pollster === 'RMG Research')?.inAverage, true);
  assert.ok(!env.approval.recent.some((poll) => poll.pollster === 'Congress poll'));

  // One series for each person, and never one person's numbers for another.
  assert.deepEqual(env.favorability.map((series) => [series.subject, series.status, series.favorable, series.unfavorable, series.net]), [
    ['Donald Trump', 'average', 37, 59, -22],
    ['JD Vance', 'too_few', null, null, null],
  ]);

  assert.equal(env.genericBallot.status, 'average');
  assert.ok(env.genericBallot.margin! > 2 && env.genericBallot.margin! < 4);
  assert.equal(env.source.name, 'VoteHub');
});

test('one pollster, old polls, and no polls are their own states, never a number', () => {
  const env = buildNationalEnvironment({ approval: [approval('Pew', '2026-10-28', 30, 68)], favorability: [], genericBallot: [ballot('Pew', '2026-08-01', 46, 42)] }, NOW);
  assert.equal(env.approval.status, 'too_few');
  assert.equal(env.approval.net, null);
  assert.equal(env.approval.recent.length, 1);
  assert.equal(env.genericBallot.status, 'stale');
  assert.equal(env.genericBallot.margin, null);
  assert.equal(env.genericBallot.newestEndDate, '2026-08-01');
  assert.equal(buildNationalEnvironment({ approval: [], favorability: [], genericBallot: [] }, NOW).approval.status, 'none');
});

test('real records make every series, with the misfiled ones left out', () => {
  const env = buildNationalEnvironment({ approval: samplePolls('approval'), favorability: samplePolls('favorability'), genericBallot: samplePolls('generic-ballot') }, new Date('2026-12-21T12:00:00Z'));
  assert.equal(env.approval.status, 'too_few');
  assert.equal(env.approval.recent[0].endDate, '2026-12-14');
  // A favorability poll VoteHub filed with "Dem" and "Rep" as its answers is not one.
  assert.ok(env.favorability.every((series) => series.recent.every((poll) => poll.answers.some((answer) => answer.choice === 'Favorable'))));
  assert.equal(env.genericBallot.status, 'stale');
  assert.ok(!('isInternal' in env.approval.recent[0]));
});

const client = (state: { fail: boolean; calls: number }) => ({
  getNewestPolls: async (pollType: string) => {
    state.calls++;
    if (state.fail) throw new Error('VoteHub down');
    return pollType === 'approval' ? [approval('Pew', '2026-10-28', 30, 68)] : pollType === 'favorability' ? [favorability('Pew', 'JD Vance', '2026-10-28', 39, 53)] : [ballot('Pew', '2026-10-28', 46, 42)];
  },
});

test('without a polls database VoteHub is read once per window, and the last good answer is served when it fails', async () => {
  let clock = NOW.getTime();
  const state = { fail: true, calls: 0 };
  const read = nationalReader(null, client(state), { now: () => clock });

  await assert.rejects(read(), /VoteHub down/);
  state.fail = false;
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(first, second);
  assert.equal(first.favorability[1].recent.length, 1);
  const fetched = state.calls;
  await read();
  assert.equal(state.calls, fetched);

  clock += NATIONAL_CACHE_MS + 1;
  state.fail = true;
  assert.equal(await read(), first);
  assert.ok(state.calls > fetched);
});

test('a polls database that can not be read falls back to VoteHub', async () => {
  const broken = { poll: { aggregate: async () => { throw new Error('connection refused'); } } };
  const state = { fail: false, calls: 0 };
  const env = await nationalReader(broken as never, client(state), { now: () => NOW.getTime() })();
  assert.equal(env.approval.recent[0].pollster, 'Pew');
});

test('the last good answer outlives a failure and is replaced by the next good one', async () => {
  let clock = 0;
  let answer: number | Error = 1;
  const cache = new LastGoodCache('Test', 100, async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  }, () => clock);
  assert.equal(await cache.get(), 1);
  clock = 101;
  answer = new Error('down');
  assert.equal(await cache.get(), 1);
  answer = 2;
  assert.equal(await cache.get(), 2);
});
