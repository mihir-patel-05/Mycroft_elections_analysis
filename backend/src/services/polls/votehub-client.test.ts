import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeVoteHubFetch, sampleAverage, samplePolls, votehubPoll } from './test-fixtures.js';
import {
  classifyPollType,
  normalizeParty,
  parsePrimarySubject,
  parseVoteHubAverage,
  parseVoteHubPoll,
  pollPage,
  raceHintFromText,
  VOTEHUB_MAX_PAGES,
  VOTEHUB_USER_AGENT,
  VoteHubClient,
  VoteHubRequestError,
} from './votehub-client.js';

test('poll types map to the Senate, the House, or nothing', () => {
  assert.equal(classifyPollType('us-senate'), 'SENATE');
  assert.equal(classifyPollType('senate'), 'SENATE');
  assert.equal(classifyPollType('us-representative'), 'HOUSE');
  assert.equal(classifyPollType('us-house'), 'HOUSE');
  for (const type of ['approval', 'generic-ballot', 'favorability', 'governor', 'us-president']) assert.equal(classifyPollType(type), null, type);
});

test('a VoteHub record parses into a poll', () => {
  const parsed = parseVoteHubPoll(votehubPoll());
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.poll, {
    externalId: 'vh-1001',
    pollType: 'us-senator',
    office: 'SENATE',
    subject: 'Ohio Senate',
    pollster: 'Emerson College',
    sponsors: ['The Hill'],
    startDate: '2026-10-18',
    endDate: '2026-10-20',
    sampleSize: 1000,
    population: 'LV',
    isInternal: false,
    partisan: null,
    url: 'https://emersoncollegepolling.com/ohio-2026/',
    stateHint: 'OH',
    districtHint: null,
    answers: [
      { choice: 'Brown', pct: 47, party: null },
      { choice: 'Husted', pct: 48, party: null },
      { choice: 'Undecided', pct: 5, party: null },
    ],
  });
});

test('the parser tolerates the variations VoteHub records show', () => {
  const parsed = parseVoteHubPoll(votehubPoll({
    id: 42,
    sponsors: 'CNN; SSRS',
    sample_size: '1,204',
    population: 'RV',
    start_date: '2026-10-21T00:00:00Z',
    end_date: '2026-10-20',
    internal: 'true',
    url: 'javascript:alert(1)',
    answers: [
      { choice: 'Brown', pct: '46.5' },
      { choice: 'Husted', pct: 47.25, party: 'Republican' },
      { choice: 'brown', pct: 3 },
      { choice: '', pct: 2 },
      { choice: 'Other', pct: 140 },
    ],
  }));
  assert.ok(parsed.ok);
  assert.equal(parsed.poll.externalId, '42');
  assert.deepEqual(parsed.poll.sponsors, ['CNN', 'SSRS']);
  assert.equal(parsed.poll.sampleSize, 1204);
  assert.equal(parsed.poll.population, 'RV');
  // A start after the end is dropped rather than stored backwards.
  assert.equal(parsed.poll.startDate, null);
  assert.equal(parsed.poll.isInternal, true);
  assert.equal(parsed.poll.url, null);
  assert.deepEqual(parsed.poll.answers, [
    { choice: 'Brown', pct: 46.5, party: null },
    { choice: 'Husted', pct: 47.25, party: 'REP' },
  ]);

  const missing = parseVoteHubPoll(votehubPoll({ id: undefined, sample_size: null, population: 'xx' }));
  assert.ok(missing.ok);
  assert.match(missing.poll.externalId, /^h:[0-9a-f]{24}$/);
  // The derived ID is stable across runs.
  assert.equal((parseVoteHubPoll(votehubPoll({ id: undefined, sample_size: null, population: 'xx' })) as typeof missing).poll.externalId, missing.poll.externalId);
  assert.equal(missing.poll.sampleSize, null);
  assert.equal(missing.poll.population, 'UNKNOWN');
});

test('records the sync cannot use are skipped with a reason', () => {
  const reasons = [
    parseVoteHubPoll(null),
    parseVoteHubPoll(votehubPoll({ poll_type: 'governor' })),
    parseVoteHubPoll(votehubPoll({ pollster: ' ' })),
    parseVoteHubPoll(votehubPoll({ end_date: 'last week' })),
    parseVoteHubPoll(votehubPoll({ answers: [{ choice: 'Brown', pct: 47 }] })),
  ].map((result) => (result.ok ? 'ok' : result.reason));
  assert.deepEqual(reasons, ['not an object', 'poll type governor is not one we store', 'no pollster', 'no end_date', 'fewer than two answers']);
  // The type it was fetched under stands in when the record has none.
  assert.equal(parseVoteHubPoll(votehubPoll({ poll_type: undefined }), 'us-representative').ok, true);
});

test('race hints come from codes and state names, never from prose', () => {
  assert.deepEqual(raceHintFromText('PA-07'), { state: 'PA', district: '07' });
  assert.deepEqual(raceHintFromText('2026 ak-al general'), { state: 'AK', district: '00' });
  assert.deepEqual(raceHintFromText('ga-sen'), { state: 'GA', district: null });
  assert.deepEqual(raceHintFromText('West Virginia Senate'), { state: 'WV', district: null });
  assert.deepEqual(raceHintFromText('voters in 5 counties'), { state: null, district: null });
  assert.deepEqual(raceHintFromText(null), { state: null, district: null });
  const house = parseVoteHubPoll(votehubPoll({ poll_type: 'us-representative', subject: 'Pennsylvania', district: '7' }));
  assert.ok(house.ok);
  assert.deepEqual([house.poll.stateHint, house.poll.districtHint], ['PA', '07']);
});

test('parties normalize to the codes the frontend colours', () => {
  assert.deepEqual(['D', 'Democratic', 'DFL', 'REP', 'gop', 'Independent', 'NPA', 'LIB', 'Green', 'Forward', '', null].map(normalizeParty),
    ['DEM', 'DEM', 'DEM', 'REP', 'REP', 'IND', 'IND', 'LIB', 'GRN', 'OTH', null, null]);
});

test('poll lists may be bare or wrapped', () => {
  assert.deepEqual(pollPage({ items: [1], total: 7 }), { polls: [1], total: 7 });
  assert.deepEqual(pollPage([1]), { polls: [1], total: 1 });
  assert.deepEqual(pollPage({ polls: [1] }), { polls: [1], total: 1 });
  assert.deepEqual(pollPage({ data: [1] }), { polls: [1], total: 1 });
  assert.throws(() => pollPage({ error: 'x' }), VoteHubRequestError);
});

test('the client paces requests, retries server errors, and gives up on client errors', async () => {
  let now = 0;
  const sleeps: number[] = [];
  const clock = { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms; } };
  let failures = 1;
  const requested: string[] = [];
  const fetchImpl = fakeVoteHubFetch({ 'us-senator': [votehubPoll()], governor: 410 }, (url) => requested.push(url.pathname + url.search));
  const flaky: typeof fetch = async (input, init) => {
    if (failures-- > 0) return new Response('busy', { status: 503 });
    return fetchImpl(input, init);
  };
  const client = new VoteHubClient({ baseUrl: 'https://polling.votehub.com/', fetchImpl: flaky, retryDelayMs: 100, minIntervalMs: 1000, clock });

  assert.equal((await client.getPolls('us-senator')).length, 1);
  assert.equal((await client.getNewestPolls('us-senator')).length, 1);
  assert.deepEqual(requested, ['/polls?poll_type=us-senator&limit=500', '/polls?poll_type=us-senator&limit=500']);
  assert.equal(client.requestCount, 3);
  // A 100 ms back-off after the 503, then the pacing gaps.
  assert.deepEqual(sleeps, [100, 900, 1000]);

  await assert.rejects(client.getPolls('governor'), (error: Error) => error instanceof VoteHubRequestError && /410/.test(error.message));
  assert.equal(client.requestCount, 4);
});

test('a long list is read page by page, and one that stops short is an error', async () => {
  const many = Array.from({ length: 1201 }, (_, index) => votehubPoll({ id: `vh-${index}` }));
  const offsets: Array<string | null> = [];
  const client = (fetchImpl: typeof fetch) => new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl });
  const paged = client(fakeVoteHubFetch({ 'us-senator': many }, (url) => offsets.push(url.searchParams.get('offset'))));
  const ids = (await paged.getPolls('us-senator')).map((poll) => (poll as { id: string }).id);
  assert.deepEqual([ids.length, new Set(ids).size], [1201, 1201]);
  assert.deepEqual(offsets, [null, '500', '1000']);

  // The newest polls take one request however long the list is.
  assert.equal((await paged.getNewestPolls('us-senator')).length, 500);
  assert.equal(offsets.length, 4);

  // An unknown type is an empty list, not an error.
  assert.deepEqual(await paged.getPolls('us-senate'), []);

  const short = client((async (input: string) => new Response(JSON.stringify({ items: new URL(input).searchParams.has('offset') ? [] : many.slice(0, 500), total: 1201 }))) as typeof fetch);
  await assert.rejects(short.getPolls('us-senator'), /500 of 1201 us-senator polls/);

  // A total that grows with every page stops at the cap instead of filling memory.
  let pages = 0;
  const endless = client((async () => new Response(JSON.stringify({ items: many.slice(0, 2), total: ++pages * 1000 }))) as unknown as typeof fetch);
  await assert.rejects(endless.getPolls('us-senator'), /more than 60 pages/);
  assert.equal(pages, VOTEHUB_MAX_PAGES);
});

test('real approval, favorability, generic ballot and primary records parse with a subject and no race', () => {
  const read = (type: string) => samplePolls(type).map((record) => {
    const parsed = parseVoteHubPoll(record, type);
    assert.ok(parsed.ok, JSON.stringify(parsed));
    const { office, subject, stateHint, districtHint, partisan, isInternal, answers } = parsed.poll;
    assert.deepEqual([office, districtHint], [null, null]);
    return [subject, stateHint, partisan, isInternal, answers.slice(0, 2).map((answer) => `${answer.choice} ${answer.pct}`).join(', ')];
  });
  const approval = read('approval');
  assert.deepEqual(approval.slice(0, 3).map((row) => row.slice(0, 4)), [['Donald Trump', null, null, false], ['Congress', null, null, false], ['Donald Trump', null, null, false]]);
  assert.equal(approval[0][4], 'Approve 38, Disapprove 62');
  // VoteHub's own misspelling, "Dissaprove", is read as the answer it is.
  assert.equal(approval[2][4], 'Approve 35, Disapprove 65');
  // A party committee's poll is marked, so it is listed and never averaged.
  assert.deepEqual(approval[3].slice(2, 4), ['REP', true]);
  assert.deepEqual(read('favorability').slice(0, 2).map((row) => row[0]), ['Donald Trump', 'JD Vance']);
  // The feed has sent the text "[null]" for "no party".
  assert.deepEqual(read('generic-ballot').map((row) => row.slice(0, 4)), [['2026', null, null, false], ['2026', null, null, false]]);
  assert.deepEqual(read('presidential-primary').map((row) => row.slice(0, 2)), [
    ['2028 Democratic', null], ['2028 Republican', null], ['2028 New Hampshire Democratic', 'NH'], ['2028 California Democratic', 'CA'],
  ]);
});

test('a primary subject names a party and, for a state primary, a place we know', () => {
  assert.deepEqual(parsePrimarySubject('2028 Democratic'), { cycle: 2028, party: 'D', state: null });
  assert.deepEqual(parsePrimarySubject('2028 West Virginia Republican'), { cycle: 2028, party: 'R', state: 'WV' });
  assert.deepEqual(parsePrimarySubject('2028 District of Columbia Republican'), { cycle: 2028, party: 'R', state: 'DC' });
  // A place we can't name is refused, never taken for a national poll.
  for (const subject of ['2028 Early States Democratic', 'Democratic', '2028', null]) assert.equal(parsePrimarySubject(subject), null, String(subject));
  const refused = parseVoteHubPoll({ ...(samplePolls('presidential-primary')[0] as object), subject: '2028 Early States Democratic' });
  assert.match(refused.ok ? '' : refused.reason, /a place we don't know/);
  const bare = parseVoteHubPoll({ ...(samplePolls('approval')[0] as object), subject: null });
  assert.equal(bare.ok ? '' : bare.reason, 'approval poll without a subject');
});

test("VoteHub's own averages are read by day, and an unreadable answer is an error", async () => {
  const approval = parseVoteHubAverage(sampleAverage('trump_approval'));
  assert.deepEqual(approval[0], { day: '2025-01-21', choice: 'approve', pct: 56, lower: null, upper: null });
  assert.deepEqual(approval.at(-1), { day: '2026-12-21', choice: 'disapprove', pct: 60.8, lower: 54.6, upper: 67.1 });
  assert.equal(approval.length, 6);
  assert.ok(parseVoteHubAverage(sampleAverage('gop_primary_2028')).some((point) => point.choice === 'Marco Rubio'));
  assert.deepEqual(parseVoteHubAverage({ '2025-01-21': { approve: { average: 140 }, disapprove: { average: '39' } }, soon: { approve: { average: 5 } } }),
    [{ day: '2025-01-21', choice: 'disapprove', pct: 39, lower: null, upper: null }]);
  for (const body of [null, {}, [], { detail: 'Not Found' }]) assert.throws(() => parseVoteHubAverage(body), VoteHubRequestError);
});

test('requests name the product and nothing else', async () => {
  let agent: string | null = null;
  const client = new VoteHubClient({ baseUrl: 'https://polling.votehub.com', retries: 0, minIntervalMs: 0, fetchImpl: (async (_url: string, init?: RequestInit) => {
    agent = new Headers(init?.headers).get('User-Agent');
    return new Response(JSON.stringify(sampleAverage('trump_approval')));
  }) as typeof fetch });
  await client.getAverage('trump_approval');
  assert.equal(agent, VOTEHUB_USER_AGENT);
  assert.doesNotMatch(VOTEHUB_USER_AGENT, /@|https?:|github|VoteInformed/i);
});
