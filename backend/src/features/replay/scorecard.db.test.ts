import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { answerSchema, ScorecardDataSchema } from './contracts.js';
import type { ReadConfig } from './load.js';
import { getScorecard } from './scorecard-read.js';
import { createNight, minute, removeNight } from './test-fixtures.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const testPollsUrl = testDatabase('TEST_POLLS_DATABASE_URL');
// Stored prices carry no contest, so these races must differ from the ones other suites price.
const KEY = 'test-scorecard-night';
const config: ReadConfig = { enabledProviderKeys: [KEY], showTestData: false };

describe('the scorecard from a database', { skip: !testDatabaseUrl || !testPollsUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const polls = new PollsPrismaClient({ datasources: { db: { url: testPollsUrl } } });
  const read = async (cutoff?: number) => {
    const answer = await getScorecard(db, polls, config, { cutoff, pollsSource: KEY });
    answerSchema(ScorecardDataSchema).parse(answer);
    assert.ok(answer.data.available);
    const { data, meta } = answer as { data: Extract<typeof answer.data, { available: true }>; meta: typeof answer.meta };
    return { data, meta, race: (code: string) => data.races.find((row) => row.code === code)!, signal: (id: string) => data.signals.find((row) => row.id === id)! };
  };
  const addPoll = (raceCode: string, pollster: string, endDate: string, answers: Array<[string, number, string]>, firstSeenAt = '2026-11-01T12:00:00Z') => polls.poll.create({
    data: {
      source: KEY, externalId: `${raceCode} ${pollster} ${endDate}`, raceCode, pollType: 'us-senator', pollster, endDate: new Date(endDate), sampleSize: 800, population: 'LV', status: 'PUBLISHED', raw: {}, contentHash: 'x',
      firstSeenAt: new Date(firstSeenAt), answers: { create: answers.map(([choice, pct, party], sortOrder) => ({ choice, pct, party, sortOrder })) },
    },
  });

  before(async () => {
    const night = await createNight(db, KEY);
    const two = (d: string, r: string) => [{ name: d, party: 'Democratic' }, { name: r, party: 'Republican' }];
    const count = (votes: Record<string, number>, at = minute(200)) => [{ at, votes }];
    await night.addRace({ code: 'CO-SEN', certified: true, candidates: two('Ann Alder', 'Bo Birch'), counts: count({ 'Ann Alder': 480, 'Bo Birch': 520 }), calls: [{ name: 'Bo Birch', at: minute(210) }] });
    await night.addRace({ code: 'CO-01', certified: 'undone', candidates: two('Di Dale', 'Ed Elm'), counts: count({ 'Di Dale': 550, 'Ed Elm': 450 }), calls: [{ name: 'Di Dale', at: minute(210) }] });
    await night.addRace({ code: 'CO-02', candidates: two('Flo Fir', 'Gus Gum'), counts: count({ 'Flo Fir': 600, 'Gus Gum': 400 }), calls: [{ name: 'Flo Fir', at: minute(210) }] });
    await night.addRace({ code: 'VT-00', candidates: [{ name: 'Hal Holly', party: 'Democratic' }], counts: count({ 'Hal Holly': 10 }), calls: [{ name: 'Hal Holly', at: minute(60) }] });
    await night.addRace({ code: 'NM-01', candidates: two('Ona Oak', 'Pat Pine'), counts: count({ 'Ona Oak': 500, 'Pat Pine': 501 }) });
    // Alaska’s winner led neither the first choices nor any call: the state’s ranked-choice count decides.
    await night.addRace({ code: 'AK-SEN', certified: true, decidingRound: { 'Lu Larch': 500, 'Mo Maple': 495 }, candidates: two('Lu Larch', 'Mo Maple'), counts: count({ 'Lu Larch': 480, 'Mo Maple': 490 }) });
    const three = [{ name: 'Ida Ivy', party: 'Democratic' }, { name: 'Jo Juniper', party: 'Republican' }, { name: 'Kit Kapok', party: 'Republican' }];
    await night.addRace({ code: 'LA-03', decidingRound: { 'Jo Juniper': 55, 'Ida Ivy': 45 }, candidates: three, counts: count({ 'Ida Ivy': 40, 'Jo Juniper': 35, 'Kit Kapok': 25 }), calls: [{ name: 'Ida Ivy', at: minute(220), kind: 'ADVANCED' }, { name: 'Jo Juniper', at: minute(220), kind: 'ADVANCED' }] });
    await night.addRace({ code: 'LA-04', candidates: three, counts: count({ 'Ida Ivy': 40, 'Jo Juniper': 35, 'Kit Kapok': 25 }), calls: [{ name: 'Ida Ivy', at: minute(220), kind: 'ADVANCED' }, { name: 'Jo Juniper', at: minute(220), kind: 'ADVANCED' }] });

    // CO-SEN: an old price, the newest before the cut-off, and one after it that had seen votes.
    for (const [price, at] of [[0.5, -180], [0.7, -20], [0.1, 45]] as const) {
      await night.addPrice('CO-SEN', 'D', price, minute(at));
      await night.addPrice('CO-SEN', 'R', 1 - price, minute(at));
    }
    await night.addPrice('CO-01', 'D', 0.9, minute(-30));
    await night.addPrice('CO-02', 'D', 0.8, minute(-60 * 7));
    await night.addPrice('LA-03', 'Jo Juniper', 0.6, minute(-30));
    await night.addPrice('LA-03', 'Ida Ivy', 0.3, minute(-30));

    await polls.poll.deleteMany({ where: { source: KEY } });
    const senate = (d: number, r: number): Array<[string, number, string]> => [['Alder', d, 'DEM'], ['Birch', r, 'REP']];
    await addPoll('CO-SEN', 'One', '2026-10-28', senate(49, 45));
    await addPoll('CO-SEN', 'Two', '2026-10-28', senate(48, 46));
    await addPoll('CO-SEN', 'Three', '2026-10-30', senate(20, 70), '2026-11-04T15:00:00Z');
    await addPoll('CO-SEN', 'Four', '2026-11-05', senate(20, 70));
    await addPoll('CO-01', 'One', '2026-10-28', [['Dale', 50, 'DEM'], ['Elm', 40, 'REP']]);
    await addPoll('CO-02', 'One', '2026-08-28', [['Fir', 50, 'DEM'], ['Gum', 40, 'REP']]);
  });
  after(async () => {
    await removeNight(db, KEY);
    await polls.poll.deleteMany({ where: { source: KEY } });
    await Promise.all([db.$disconnect(), polls.$disconnect()]);
  });

  test('the scorecard reads the newest price at or before the cut-off', async () => {
    const { race, data } = await read();
    const [price] = race('CO-SEN').signals;
    assert.deepEqual(price, { signal: 'kalshi-price', value: 0.7, favours: 'D', asOf: new Date(minute(-20) * 1000).toISOString(), right: false, error: 0.49 });
    assert.equal(data.cutoff, '2026-11-03T23:00:00.000Z');
    const earlier = await read(minute(-120));
    assert.deepEqual(earlier.race('CO-SEN').signals[0].error, 0.25, 'an hour earlier the price was even');
    assert.equal(earlier.race('CO-SEN').signals[0].favours, null, 'a tie favours no one');
    assert.ok(earlier.meta.limitations.some((note) => note.startsWith('A signal was level in CO-SEN')));
    assert.equal(earlier.data.misses.some((miss) => miss.signal === 'kalshi-price'), false);
  });

  test('every race is scored or counted with its reason', async () => {
    const { signal } = await read();
    const price = signal('kalshi-price');
    assert.deepEqual([price.scored, price.of, price.certified, price.provisional], [3, 8, 2, 1]);
    assert.deepEqual(price.notScored.find(({ reason }) => reason.startsWith('Went to a runoff'))!.codes, ['LA-04']);
    assert.deepEqual(Object.fromEntries(price.notScored.map(({ reason, count }) => [reason, count])), {
      'No Kalshi market stored': 1, 'No price in the 6 hours before the cut-off': 1, 'No winner yet': 1, 'Unopposed, so there was nothing to predict': 1, 'Went to a runoff whose winner is not stored yet': 1,
    });
  });

  test('the polling average uses only polls that were out by the cut-off', async () => {
    const { race, signal } = await read();
    const score = race('CO-SEN').signals.find((entry) => entry.signal === 'poll-average');
    // 48.5 to 45.5 against a result of 48 to 52.
    assert.deepEqual(score, { signal: 'poll-average', value: 3, favours: 'D', asOf: '2026-10-28', right: false, error: 7 });
    assert.equal(signal('poll-average').brier, null);
    const reasons = Object.fromEntries(signal('poll-average').notScored.map(({ reason, count }) => [reason, count]));
    assert.equal(reasons['Only one pollster, which is not an average'], 1);
    assert.equal(reasons['No independent poll ended in the 30 days before the cut-off'], 1);
  });

  test('a runoff is scored on its runoff, and ranked choice on its final round', async () => {
    const { race, meta } = await read();
    assert.deepEqual([race('LA-03').winnerName, race('LA-03').winner], ['Jo Juniper', 'R']);
    assert.deepEqual(race('LA-03').signals[0], { signal: 'kalshi-price', value: 0.6, favours: 'R', asOf: new Date(minute(-30) * 1000).toISOString(), right: true, error: 0.13 });
    assert.ok(meta.limitations.some((note) => note === 'LA-03: scored on the runoff, and the margin is the runoff’s.'));
    assert.deepEqual([race('LA-03').margin, race('LA-03').certified], [-10, true]);
    assert.equal(race('CO-01').certified, false, 'a certification taken back');
    assert.equal(race('AK-SEN').winnerName, 'Lu Larch');
    assert.equal(race('LA-04').winner, null);
  });

  test('the same races, the misses and the calibration come from the scored races', async () => {
    const { data } = await read();
    assert.equal(data.sameRaces.races, 1);
    assert.deepEqual(data.misses.map(({ code, signal, favoured, winner, margin }) => [code, signal, favoured, winner, margin]), [['CO-SEN', 'kalshi-price', 'D', 'R', -4], ['CO-SEN', 'poll-average', 'D', 'R', -4]]);
    assert.deepEqual(data.calibration[0].bins.map((bin) => [bin.from, bin.races, bin.wonShare]), [[0.6, 1, 1], [0.7, 1, 0], [0.9, 1, 1]]);
  });

  test('without the polls database the polling average is missing, not zero', async () => {
    const answer = await getScorecard(db, null, config);
    assert.ok(answer.data.available);
    const average = answer.data.signals.find((signal) => signal.id === 'poll-average')!;
    assert.deepEqual([average.scored, average.averageError], [0, null]);
    assert.ok(average.notScored.some(({ reason }) => reason === 'The polls database is not connected'));
  });

  test('no results stored is said', async () => {
    assert.equal((await getScorecard(db, polls, { ...config, enabledProviderKeys: ['no-such-source'] })).data.available, false);
  });
});
