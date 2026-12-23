import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import { answerSchema, CountDataSchema, ReplayDataSchema, ReplayPricesDataSchema, ReplayRaceDataSchema } from './contracts.js';
import type { ReadConfig } from './load.js';
import { getCount, getReplay, getReplayPrices, getReplayRace } from './replay.js';
import { createNight, minute, removeNight } from './test-fixtures.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const KEY = 'test-replay-night';
const config: ReadConfig = { enabledProviderKeys: [KEY], showTestData: false };

/** Checks an answer against its contract, and returns its data once it is there. */
function checked<T extends z.ZodType>(schema: T, answer: { data: unknown; meta: unknown } | null) {
  answerSchema(schema).parse(answer);
  const { data, meta } = answer as { data: z.infer<T> & { available: boolean }; meta: { isMockData: boolean; limitations: string[]; sources: unknown[] } };
  assert.ok(data.available, JSON.stringify(data));
  return { data: data as Extract<z.infer<T>, { available: true }>, meta };
}

describe('the replay from a database', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });

  before(async () => {
    const night = await createNight(db, KEY);
    const [alder, birch, cedar] = ['Ann Alder', 'Bo Birch', 'Cy Cedar'];
    await night.addRace({
      code: 'NH-SEN',
      candidates: [{ name: alder, party: 'Democratic' }, { name: birch, party: 'Republican' }, { name: cedar, party: null }],
      counts: [
        { at: minute(-30), votes: { [alder]: 0, [birch]: 0, [cedar]: 0 } },
        { at: minute(70), votes: { [alder]: 70, [birch]: 28, [cedar]: 2 }, counties: { '33011': { [alder]: 70, [birch]: 28, [cedar]: 2 } } },
        // The count comes back from a gap past half, and then goes down.
        { at: minute(165), votes: { [alder]: 330, [birch]: 270, [cedar]: 10 }, unnamed: 5, counties: { '33011': { [alder]: 200, [birch]: 100, [cedar]: 5 }, '33015': { [alder]: 130, [birch]: 170, [cedar]: 5 } } },
        { at: minute(180), votes: { [alder]: 300, [birch]: 270, [cedar]: 10 }, unnamed: 5 },
        { at: minute(200), votes: { [alder]: 480, [birch]: 500, [cedar]: 15 }, unnamed: 5, counties: { '33011': { [alder]: 300, [birch]: 190, [cedar]: 8 }, '33015': { [alder]: 180, [birch]: 310, [cedar]: 7 } } },
        // Weeks later a pass stored the same count again.
        { at: minute(30_000), votes: { [alder]: 480, [birch]: 500, [cedar]: 15 }, unnamed: 5, counties: { '33011': { [alder]: 300, [birch]: 190, [cedar]: 8 }, '33015': { [alder]: 180, [birch]: 310, [cedar]: 7 } } },
      ],
      calls: [{ name: alder, at: minute(170), retractedAt: minute(182) }, { name: birch, at: minute(210), sourceTime: false }],
    });
    await night.addRace({
      code: 'NH-01', certified: true,
      candidates: [{ name: 'Di Dale', party: 'Democratic' }, { name: 'Ed Elm', party: 'Republican' }],
      counts: [
        { at: minute(80), votes: { 'Di Dale': 40, 'Ed Elm': 60 }, counties: { '33011': { 'Di Dale': 40, 'Ed Elm': 60 } } },
        { at: minute(190), votes: { 'Di Dale': 150, 'Ed Elm': 250 }, counties: { '33011': { 'Di Dale': 150, 'Ed Elm': 250 } } },
        { at: minute(191), votes: { 'Di Dale': 999, 'Ed Elm': 1 }, isTestData: true },
      ],
      calls: [{ name: 'Ed Elm', at: minute(195) }, { name: 'Di Dale', at: minute(196), isTestData: true }],
    });
    await night.addRace({
      code: 'NH-02', certified: true,
      candidates: [{ name: 'Flo Fir', party: 'Democratic' }, { name: 'Gus Gum', party: 'Republican' }],
      // The source's clock was three hours ahead for the last count.
      counts: [{ at: minute(90), votes: { 'Flo Fir': 100, 'Gus Gum': 50 } }, { at: minute(192), votes: { 'Flo Fir': 350, 'Gus Gum': 250 }, sourceAt: minute(372) }],
      calls: [{ name: 'Flo Fir', at: minute(193) }],
    });
    await night.addRace({ code: 'VT-00', candidates: [{ name: 'Hal Holly', party: 'Democratic' }], counts: [{ at: minute(-30), votes: { 'Hal Holly': 0 } }], calls: [{ name: 'Hal Holly', at: minute(60) }] });
    await night.addRace({
      // The runoff's result is entered later, on the same race.
      code: 'LA-05', decidingRound: { 'Jo Juniper': 55, 'Ida Ivy': 45 }, candidates: [{ name: 'Ida Ivy', party: 'Democratic' }, { name: 'Jo Juniper', party: 'Republican' }, { name: 'Kit Kapok', party: 'Republican' }],
      counts: [{ at: minute(200), votes: { 'Ida Ivy': 40, 'Jo Juniper': 35, 'Kit Kapok': 25 } }],
      calls: [{ name: 'Ida Ivy', at: minute(220), kind: 'ADVANCED' }, { name: 'Jo Juniper', at: minute(220), kind: 'ADVANCED' }],
    });
    await night.addRace({ code: 'AK-SEN', candidates: [{ name: 'Lu Larch', party: 'Democratic' }, { name: 'Mo Maple', party: 'Republican' }], counts: [] });
    // Nobody could read the feed from 8:00 to 8:45 PM, and the House list was down until 9:00.
    await night.addReads(-40, 120);
    await night.addReads(121, 164, 'FAILED', 'civicAPI answered 502');
    await night.addReads(165, 179, 'PARTIAL', 'House aggregate: civicAPI answered 502');
    await night.addReads(180, 400);
    await night.addPrice('NH-SEN', 'D', 0.6, minute(1));
    await night.addPrice('NH-SEN', 'R', 0.41, minute(1));
    await night.addPrice('NH-SEN', 'R', 0.9, minute(61), { priceType: 'LAST_TRADE' });
    await night.addPrice('NH-SEN', 'R', 0.99, minute(60 * 40));
    await night.addPrice('NH-01', 'R', 0.8, minute(2));
    await night.addPrice('LA-05', 'Jo Juniper', 0.3, minute(2));
    await night.addPrice('LA-05', 'Kit Kapok', 0.2, minute(2));
  });
  after(async () => {
    await removeNight(db, KEY);
    await db.$disconnect();
  });

  test('the last frame matches the current results', async () => {
    const { data, meta } = checked(ReplayDataSchema, await getReplay(db, config));
    const contests = await db.contest.findMany({
      where: { source: { key: KEY }, electionEvent: { type: 'GENERAL' }, currentSnapshotId: { not: null } },
      include: { currentSnapshot: { include: { candidateVotes: { where: { reportingUnit: { parentId: null } }, include: { candidacy: true } }, contestMetrics: { where: { reportingUnit: { parentId: null } } } } } },
    });
    assert.equal(data.contests.length, contests.length);
    for (const contest of contests) {
      const shown = data.contests.find((row) => row.contestId === contest.id)!;
      const last = shown.points.at(-1)!;
      assert.ok(last[0] < data.frames.length);
      assert.deepEqual(last.slice(2), shown.final.votes, `${shown.code}: the last point is the final count`);
      assert.equal(shown.final.total, Number(contest.currentSnapshot!.contestMetrics[0].votesCounted));
      for (const row of contest.currentSnapshot!.candidateVotes) {
        assert.equal(shown.final.votes[shown.candidates.findIndex((candidate) => candidate.id === row.candidacy.personId)], Number(row.votes));
      }
    }
    assert.equal(meta.isMockData, false);
    assert.ok(meta.limitations.some((note) => note.includes('AK-SEN')), 'a race with no result is named');
  });

  test('each frame shows the newest count at or before it, with its own time', async () => {
    const { data } = checked(ReplayDataSchema, await getReplay(db, config));
    const senate = data.contests.find((row) => row.code === 'NH-SEN')!;
    for (const [frame, asOf] of senate.points) {
      assert.ok(asOf <= data.frames[frame]);
      assert.ok(frame === 0 || asOf > data.frames[frame - 1]);
    }
    assert.deepEqual(senate.points.map((point) => point.slice(1)), [
      [minute(-30), 0, 0, 0, 0], [minute(70), 70, 28, 2, 0], [minute(165), 330, 270, 10, 5], [minute(180), 300, 270, 10, 5], [minute(200), 480, 500, 15, 5],
    ]);
    assert.equal(senate.final.asOf, minute(30_000), 'the same count, confirmed later');
    assert.deepEqual(senate.candidates.map(({ party, partyLabel }) => [party, partyLabel]), [['D', 'Democratic'], ['R', 'Republican'], ['O', 'No party listed'], ['O', 'Write-in']]);
    assert.deepEqual([data.firstClose, data.lastCall, data.end], [minute(60), minute(220), minute(220)]);
    assert.equal(data.contests.find((row) => row.code === 'NH-02')!.points.at(-1)![1], minute(192), 'a source time in the future is not used');
  });

  test('calls keep their time, their source and their withdrawal', async () => {
    const { data, meta } = checked(ReplayDataSchema, await getReplay(db, config));
    const calls = data.calls.filter((call) => call.code === 'NH-SEN');
    assert.deepEqual(calls.map(({ party, at, sourceTime, retractedAt, calledBy }) => [party, at, sourceTime, retractedAt, calledBy]), [
      ['D', minute(170), true, minute(182), 'Test results decision desk'], ['R', minute(210), false, null, 'Test results decision desk'],
    ]);
    const kinds = Object.fromEntries(data.contests.map((row) => [row.code, row.kind]));
    assert.deepEqual(kinds, { 'LA-05': 'runoff', 'NH-01': 'normal', 'NH-02': 'normal', 'NH-SEN': 'normal', 'VT-00': 'unopposed' });
    assert.deepEqual(data.calls.filter((call) => call.code === 'LA-05').map(({ kind, party, at }) => [kind, party, at]), [['runoff', 'D', minute(220)], ['runoff', 'R', minute(220)]], 'advancing to a runoff is not winning');
    assert.deepEqual(data.contests.find((row) => row.code === 'LA-05')!.final.votes, [40, 35, 25], 'still the first round once the runoff is in');
    assert.ok(meta.limitations.some((note) => note.startsWith('LA-05: nobody won on Nov 3')));
  });

  test('a gap is when a chamber could not be read, and only while votes were counted', async () => {
    const { data } = checked(ReplayDataSchema, await getReplay(db, config));
    const gaps = Object.fromEntries(data.contests.map((row) => [row.code, row.gaps]));
    assert.deepEqual(gaps['NH-SEN'], [[minute(120), minute(165)]]);
    assert.deepEqual(gaps['NH-01'], [[minute(120), minute(180)]], 'the House list was down for longer');
    assert.deepEqual(gaps['VT-00'], []);
  });

  test('test data shows only when it is allowed, and says so', async () => {
    const hidden = checked(ReplayDataSchema, await getReplay(db, config));
    assert.deepEqual(hidden.data.contests.find((row) => row.code === 'NH-01')!.final.votes, [150, 250]);
    assert.equal(hidden.data.calls.filter((call) => call.code === 'NH-01').length, 1);
    const shown = checked(ReplayDataSchema, await getReplay(db, { ...config, showTestData: true }));
    assert.deepEqual(shown.data.contests.find((row) => row.code === 'NH-01')!.final.votes, [999, 1]);
    assert.equal(shown.meta.isMockData, true);
    assert.match(shown.meta.limitations[0], /TEST DATA/);
  });

  test('prices are the stored ones, stop a day after the call, and never fill in the other side', async () => {
    const { data, meta } = checked(ReplayPricesDataSchema, await getReplayPrices(db, config));
    assert.deepEqual(data.contests, [
      // Two Republicans had contracts, so the party has no one price, and the Democrat had none.
      { code: 'NH-01', points: [[minute(0), null, 0.8]] },
      { code: 'NH-SEN', points: [[minute(0), 0.6, 0.41], [minute(60), null, 0.9]] },
    ]);
    assert.match(data.priceType, /last trade/i);
    assert.ok(meta.limitations.some((note) => note.includes('4 races have no')));
  });

  test('one race lists every stored count and its counties', async () => {
    const { data } = checked(ReplayRaceDataSchema, await getReplayRace(db, config, 'NH-SEN'));
    assert.equal(data.contest.points.length, 6, 'the count stored again is listed too');
    assert.ok(data.contest.points.every((point) => point[0] === point[1]));
    assert.deepEqual(data.prices.length, 2);
    assert.deepEqual(data.counties.map(({ fips, name, points, gaps }) => [fips, name, points.length, gaps]), [
      ['33011', 'Hillsborough', 3, [[minute(120), minute(165)], [minute(180), minute(200)]]],
      ['33015', 'Rockingham', 2, [[minute(70), minute(165)], [minute(180), minute(200)]]],
    ]);
    assert.deepEqual(data.counties[0].final, { votes: [300, 190, 8, 0], total: 498 });
    assert.equal(await getReplayRace(db, config, 'NH-03'), null);
    assert.deepEqual((await getReplayRace(db, config, 'AK-SEN'))!.data, { available: false, reason: 'This race has no stored result.' });
  });

  test('the count: milestones, the shift, and a count that went down', async () => {
    const { data } = checked(CountDataSchema, await getCount(db, config, 'senate', null));
    const [row] = data.rows;
    assert.equal(data.rows.length, 1);
    assert.deepEqual([row.place, row.name, row.finalTotal, row.certified, row.pollsClose], ['NH', 'New Hampshire', 1000, false, minute(120)]);
    assert.deepEqual(row.p50, { from: minute(120), to: minute(165) }, 'passed half in the gap');
    assert.deepEqual([row.p90, row.p99], [{ at: minute(200) }, { at: minute(200) }]);
    assert.deepEqual([row.marginAt10, row.finalMargin, row.shift, row.wentDown], [42, -2, -44, true]);
  });

  test('the count: a state’s House row adds up its races, and a state view lists counties', async () => {
    const house = checked(CountDataSchema, await getCount(db, config, 'house', null)).data.rows.find((row) => row.place === 'NH')!;
    assert.deepEqual(house.points, [[minute(80), 100, 40, 60], [minute(90), 250, 140, 110], [minute(190), 550, 250, 300], [minute(192), 1000, 500, 500]]);
    assert.equal(house.finalTotal, 1000);
    assert.equal(house.finalMargin, 0);
    assert.equal(house.certified, true);
    const counties = checked(CountDataSchema, await getCount(db, config, 'senate', 'NH')).data;
    assert.deepEqual(counties.rows.map(({ place, name, finalTotal }) => [place, name, finalTotal]), [['33011', 'Hillsborough', 498], ['33015', 'Rockingham', 497]]);
    assert.equal((await getCount(db, config, 'senate', 'VT')).data.available, false);
  });

  test('nothing stored is said, not shown as zeros', async () => {
    const empty = { ...config, enabledProviderKeys: ['no-such-source'] };
    for (const answer of [await getReplay(db, empty), await getReplayPrices(db, empty), await getReplayRace(db, empty, 'NH-SEN'), await getCount(db, empty, 'senate', null)]) {
      assert.equal(answer!.data.available, false);
    }
  });
});
