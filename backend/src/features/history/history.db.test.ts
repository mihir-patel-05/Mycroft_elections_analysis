import 'dotenv/config';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { CompareDataSchema, ElectionsDataSchema, PlaceDataSchema, envelopeSchema, type CompareRow } from './contracts.js';
import { savedResults2026 } from './fixtures/saved-results.js';
import { importPastResults, type PastDataset } from './import.js';
import { checkPastFile, type PastOffice } from './past-file.js';
import { parsePlace } from './places.js';
import { results2026 } from './results-2026.js';
import { HistoryInputError, compareAnswer, electionsAnswer, loadElections, parseCompare, placeAnswer, type Elections, type HistoryDeps } from './service.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const skip = !testDatabaseUrl;
const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl ?? 'postgresql://unused' } } });
const folder = new URL('../../../../CODE/public/data/past-results/', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('meta.json', folder), 'utf8')) as { offices: Record<PastOffice, PastDataset> & { president: { earlier: PastDataset } } };

// The real files, moved to years no real file has, so the test never touches real rows.
const FILES = { 'president-1996': 1900, 'president-2020': 1904, 'president-2024': 1908, 'house-2022': 1906, 'house-2024': 1910, 'senate-2014': 1905, 'senate-2020': 1911 };
const years = Object.values(FILES);
const current = results2026(savedResults2026());
const deps: HistoryDeps = { db, current: async () => current, acsYear: 1899 };
let loaded: Elections;

async function clean() {
  await db.areaDemographics.deleteMany({ where: { acsYear: 1899 } });
  await db.historicalResult.deleteMany({ where: { year: { in: years } } });
  await db.ingestionRun.deleteMany({ where: { OR: years.map((year) => ({ metadata: { path: ['year'], equals: year } })) } });
}

before(async () => {
  if (skip) return;
  await clean();
  for (const [name, year] of Object.entries(FILES)) {
    const raw = JSON.parse(readFileSync(new URL(`${name}.json`, folder), 'utf8'));
    const file = checkPastFile({ ...raw, year }, { office: raw.office, year });
    await importPastResults(db, file, name === 'president-1996' ? meta.offices.president.earlier : meta.offices[file.office], { text: JSON.stringify(file), storageKey: `test:history-${name}`, contentType: 'application/json' });
  }
  loaded = await loadElections(deps);
});
after(async () => {
  if (!skip) await clean();
  await db.$disconnect();
});

const compare = async (from: string, to: string, geography: string, state?: string) => {
  const answer = envelopeSchema(CompareDataSchema).parse(JSON.parse(JSON.stringify(await compareAnswer(deps, parseCompare({ from, to, geography, state }, loaded.elections)))));
  const rows = new Map(answer.data.rows.map((row) => [row.place, row]));
  assert.equal(rows.size, answer.data.rows.length, 'one row per place');
  assert.equal(Object.values(answer.data.counts).reduce((sum, count) => sum + count, 0), rows.size, 'every row is counted');
  return { ...answer, rows, row: (id: string): CompareRow => rows.get(id)! };
};

test('the list names every election, its levels and its source', { skip }, () => {
  const { data, meta: info } = envelopeSchema(ElectionsDataSchema).parse(JSON.parse(JSON.stringify(electionsAnswer(loaded))));
  const find = (id: string) => data.elections.find((election) => election.id === id)!;
  assert.deepEqual(find('1908-president').geographies, ['state', 'county']);
  assert.deepEqual(find('1900-president').geographies, ['state'], 'before 2000 there are no counties');
  assert.match(find('1900-president').source.name, /U\.S\. President 1976–2024/);
  assert.deepEqual(find('1906-house').geographies, ['state', 'district']);
  assert.deepEqual(find('2026-house').geographies, ['state', 'district', 'county']);
  assert.equal(find('1908-president').status, 'final');
  assert.equal(find('2026-senate').status, 'provisional');
  assert.equal(find('1908-president').source.asOf, '2026-02-25T00:00:00.000Z');
  assert.deepEqual(data.elections.map((election) => election.year), data.elections.map((election) => election.year).sort((a, b) => b - a), 'newest first');
  assert.ok(info.sources.some((source) => source.name === 'civicAPI'));
});

test('president compares by state and by county', { skip }, async () => {
  const state = await compare('1904-president', '1908-president', 'state');
  assert.equal(state.data.counts.compared, 51);
  // Pennsylvania, 2020 and 2024.
  assert.deepEqual(state.row('PA').from, { d: 3458229, r: 3377674, o: 79380, total: 6915283 });
  assert.deepEqual([state.row('PA').marginFrom, state.row('PA').marginTo, state.row('PA').swing], [1.1649, -1.7097, -2.8746]);
  assert.equal(state.data.differentOffices, false);

  const county = await compare('1904-president', '1908-president', 'county');
  assert.equal(county.data.counts.compared, 3112);
  assert.equal(county.row('42101').name, 'Philadelphia County');
  assert.deepEqual([county.row('02020').status, county.row('02020').from], ['no-result', null], 'Alaska has no counties');
  assert.ok(county.meta.limitations.some((note) => note.includes('Alaska')));
  const one = await compare('1904-president', '1908-president', 'county', 'DE');
  assert.deepEqual([...one.rows.keys()], ['10001', '10003', '10005']);
});

test('president compares across 2000 by state, and says there are no counties before it', { skip }, async () => {
  const { data, row } = await compare('1900-president', '1904-president', 'state');
  assert.equal(data.counts.compared, 51);
  // Pennsylvania, 1996 and 2020.
  assert.deepEqual(row('PA').from, { d: 2215819, r: 1801169, o: 484319, total: 4501307 });
  assert.throws(() => parseCompare({ from: '1900-president', to: '1904-president', geography: 'county' }, loaded.elections), /no 1900 President results by county.*by state/);
});

test('House districts compare when their lines match, and states when both parties ran everywhere', { skip }, async () => {
  const district = await compare('1906-house', '1910-house', 'district');
  // These years are before the lines we've checked, so only whole-state seats compare.
  assert.equal(district.row('PA-07').status, 'redrawn');
  assert.equal(district.row('PA-07').swing, null);
  assert.equal(district.row('WY-00').status, 'compared');
  const state = await compare('1906-house', '1910-house', 'state');
  assert.equal(state.rows.size, 50, 'D.C. has no House race');
  assert.equal(state.row('OH').status, 'compared');
  assert.equal(state.row('MA').status, 'unopposed');
  assert.ok(state.row('MA').to!.total > 0, 'the votes are still shown');
});

test('Senate compares the race that decided the seat, and says where there was none', { skip }, async () => {
  const senate = await compare('1905-senate', '1911-senate', 'state');
  assert.equal(senate.row('PA').status, 'no-contest');
  assert.deepEqual(senate.row('GA').to, { d: 2269262, r: 2213979, o: 0, total: 4483241 }, "Georgia's regular runoff");
  assert.ok(senate.meta.limitations.some((note) => note.includes('went to a runoff') && note.includes('GA-SEN')));
  assert.ok(senate.meta.limitations.some((note) => note.includes('special election') && note.includes('GA-SEN')));
});

test('2026 compares with the past, provisional and by county', { skip }, async () => {
  const senate = await compare('1911-senate', '2026-senate', 'state');
  assert.equal(senate.row('DE').status, 'compared');
  assert.equal(senate.row('DE').provisional, true);
  assert.equal(senate.row('ID').status, 'unopposed');
  const house = await compare('1908-president', '2026-house', 'county');
  assert.equal(house.data.differentOffices, true);
  assert.equal(house.row('12095').status, 'unopposed', 'Orange County, FL has an unopposed district in it');
  assert.equal(house.row('18141').status, 'no-result', 'St. Joseph County, IN is missing from the count');
  assert.equal(house.row('11001').status, 'no-contest', 'D.C. elects no voting member');
  assert.equal(house.row('18039').status, 'compared', 'Elkhart County, IN');
  assert.ok(house.meta.limitations.some((note) => note.includes('6 of 6 2026 House races have county results')));
});

test('a place lists every election it has a result for', { skip }, async () => {
  const place = async (id: string, read = deps) => {
    const answer = await placeAnswer(read, parsePlace(id)!, loaded);
    return answer && envelopeSchema(PlaceDataSchema).parse(JSON.parse(JSON.stringify(answer)));
  };
  const georgia = (await place('GA'))!.data;
  const ours = georgia.elections.filter((entry) => years.includes(entry.election.year));
  assert.deepEqual(ours.map((entry) => `${entry.election.id} ${entry.stage}${entry.special ? ' special' : ''}`), [
    '1911-senate runoff', '1911-senate general', '1911-senate runoff special', '1911-senate general special',
    '1910-house general', '1908-president general', '1906-house general', '1905-senate general', '1904-president general', '1900-president general',
  ]);
  assert.equal(ours[0].candidates[0].name, 'Jon Ossoff');
  assert.equal(ours[0].raceCode, null, 'only 2026 races have a page');

  const colorado = (await place('CO-07'))!.data.elections[0];
  assert.deepEqual([colorado.election.id, colorado.raceCode, colorado.status, colorado.provisional], ['2026-house', 'CO-07', 'ok', true]);
  const orange = (await place('12095'))!.data.elections.find((entry) => entry.election.id === '2026-house')!;
  assert.deepEqual([orange.status, orange.tally, orange.candidates.length, orange.raceCode], ['unopposed', null, 0, null]);
  assert.match(orange.note!, /FL-09 and FL-10/);
  assert.equal(await place('42999'), null);

  // Its earlier results were on other lines; 2026 is on today's.
  const pa07 = (await place('PA-07'))!.data;
  assert.deepEqual(pa07.elections.filter((entry) => years.includes(entry.election.year)).map((entry) => [entry.election.id, entry.earlierLines]), [['1910-house', true], ['1906-house', true]]);
  assert.equal(colorado.earlierLines, false);
  assert.equal(pa07.factsSource, null);
});

test('a 2026 runoff is compared, listed first, and counted once in the state', { skip }, async () => {
  const saved = savedResults2026().filter((item) => item.data!.contest.districtCode === '05');
  const data = saved[0].data!;
  const both = (['D', 'R'] as const).map((party) => data.candidates.find((item) => item.party?.abbreviation === party)!);
  data.finalStatus = { ...data.finalStatus!, status: 'CERTIFIED', runoff: { sourceUrl: 'https://example.test/runoff', results: both.map((item, i) => ({ candidateId: item.id, candidacyId: item.candidacyId, votes: [40_000, 60_000][i], isWinner: i === 1 })) } };
  const read: HistoryDeps = { ...deps, current: async () => results2026(saved) };
  const elections = await loadElections(read);
  const place = async (id: string) => envelopeSchema(PlaceDataSchema).parse(JSON.parse(JSON.stringify(await placeAnswer(read, parsePlace(id)!, elections)))).data.elections.filter((entry) => entry.election.id === '2026-house');
  const runoff = { d: 40_000, r: 60_000, o: 0, total: 100_000 };
  assert.deepEqual((await place('LA-05')).map((entry) => [entry.stage, entry.tally!.total]), [['runoff', 100_000], ['general', data.totalVotes]]);
  assert.deepEqual((await place('LA')).map((entry) => entry.tally), [runoff], 'one round, not both');
  const answer = async (geography: string) => compareAnswer(read, parseCompare({ from: '1910-house', to: '2026-house', geography }, elections.elections));
  assert.deepEqual((await answer('district')).data.rows.find((row) => row.place === 'LA-05')!.to, runoff);
  assert.equal(elections.elections.find((election) => election.id === '2026-house')!.note, '1 of 1 races have county results.');
  const county = await compareAnswer(read, parseCompare({ from: '1908-president', to: '2026-house', geography: 'county', state: 'LA' }, elections.elections));
  assert.ok(county.meta.limitations.some((note) => note.includes('a runoff decided LA-05, but the county numbers here are the first round')));
});

test('Census facts come with the place, and are null when there are none', { skip }, async () => {
  const before = await compare('1904-president', '1908-president', 'state', 'PA');
  assert.deepEqual([before.row('PA').facts, before.data.factsSource], [null, null]);
  const { sourceId, ingestionRunId } = await db.historicalResult.findFirstOrThrow({ where: { year: 1904 } });
  const area = { acsYear: 1899, catalogVersion: 'test', sourceUrl: 'https://example.test', sourceId, ingestionRunId, fetchedAt: new Date(), moes: {} };
  await db.areaDemographics.create({ data: { ...area, geoType: 'STATE', geoid: '42', name: 'Pennsylvania', stateCode: 'PA', estimates: { B01003_001: 13_000_000, B19013_001: 76_000, B15003_001: 1000, B15003_022: 200, B15003_023: 100, B15003_024: 20, B15003_025: 14 } } });
  const after = await compare('1904-president', '1908-president', 'state', 'PA');
  assert.deepEqual(after.row('PA').facts, { population: 13_000_000, density: null, medianIncome: 76_000, bachelors: 33.4 });
  assert.match(after.data.factsSource!.name, /American Community Survey/);
  const { data } = envelopeSchema(PlaceDataSchema).parse(JSON.parse(JSON.stringify(await placeAnswer(deps, parsePlace('PA')!, loaded))));
  assert.deepEqual([data.facts, data.factsSource], [after.row('PA').facts, after.data.factsSource]);
});

test('a request we cannot answer says why', { skip }, async () => {
  const reason = (query: Record<string, unknown>) => {
    try {
      parseCompare(query, loaded.elections);
    } catch (error) {
      assert.ok(error instanceof HistoryInputError);
      return error.message;
    }
    return assert.fail('accepted');
  };
  const good = { from: '1904-president', to: '1908-president', geography: 'county' };
  assert.match(reason({ ...good, from: undefined }), /Give from/);
  assert.match(reason({ ...good, from: ['a', 'b'] }), /Give from once/);
  assert.match(reason({ ...good, to: '1907-president' }), /no election "1907-president"/);
  assert.match(reason({ ...good, from: good.to, to: good.from }), /earlier election/);
  assert.match(reason({ ...good, to: good.from }), /two different/);
  assert.match(reason({ ...good, geography: 'town' }), /state, district or county/);
  assert.match(reason({ from: '1906-house', to: '1910-house', geography: 'county' }), /no 1906 House results by county.*state and district/);
  assert.match(reason({ ...good, state: 'pa' }), /two-letter code/);
});

test('over HTTP: 200 with caching, 304, 400 and 404', { skip }, async () => {
  process.env.DATABASE_URL = testDatabaseUrl;
  const { default: express } = await import('express');
  const { default: router } = await import('../../routes/history-v1.routes.js');
  const { prisma } = await import('../../config/database.js');
  const server = express().use('/api/v1', router).listen(0);
  try {
    const get = (path: string, headers = {}) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1${path}`, { headers });
    const path = '/compare?from=1904-president&to=1908-president&geography=state';
    const first = await get(path);
    assert.equal(first.status, 200);
    const { CACHE_POLICIES } = await import('../../utils/v1-http.js');
    assert.equal(first.headers.get('cache-control'), CACHE_POLICIES.stable, 'two past elections');
    envelopeSchema(CompareDataSchema).parse(await first.json());
    assert.equal((await get(path, { 'if-none-match': first.headers.get('etag')! })).status, 304);
    const list = await get('/elections');
    assert.equal(list.headers.get('cache-control'), CACHE_POLICIES.standard, 'the list includes 2026');
    const bad = await get('/compare?from=1904-president&to=1908-president&geography=town');
    assert.deepEqual([bad.status, await bad.json()], [400, { error: 'geography must be state, district or county.' }]);
    assert.equal(bad.headers.get('cache-control'), 'no-store');
    assert.equal((await get('/places/nowhere')).status, 400);
    assert.equal((await get('/places/42999')).status, 404);
    assert.equal((await get('/places/PA')).status, 200);
  } finally {
    server.close();
    await prisma.$disconnect();
  }
});
