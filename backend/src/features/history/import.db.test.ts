import 'dotenv/config';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { importPastResults, PAST_SOURCE_KEYS, storedTotals, totalsOf, type PastDataset } from './import.js';
import { checkPastFile, rowsOf, type PastFile, type PastOffice } from './past-file.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const skip = !testDatabaseUrl;
const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl ?? 'postgresql://unused' } } });
// The real files, moved to years no real file has, so the test never touches real rows.
const YEAR = 1901;
const PRESIDENT_YEAR = 1902;
const STATE_YEAR = 1903;
const folder = new URL('../../../../CODE/public/data/past-results/', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('meta.json', folder), 'utf8')) as { offices: Record<PastOffice, PastDataset> & { president: { earlier: PastDataset } } };

const moved = (name: string, year: number) => {
  const file = JSON.parse(readFileSync(new URL(`${name}.json`, folder), 'utf8'));
  return checkPastFile({ ...file, year }, { office: file.office, year });
};
const load = (file: PastFile) => importPastResults(db, file, meta.offices[file.office], { text: JSON.stringify(file), storageKey: `test:past-results-${file.year}`, contentType: 'application/json' });
const changes = ({ inserted, updated, removed, unchanged }: Awaited<ReturnType<typeof load>>) => ({ inserted, updated, removed, unchanged });

async function clean() {
  const where = { year: { in: [YEAR, PRESIDENT_YEAR, STATE_YEAR] } };
  await db.historicalResult.deleteMany({ where });
  await db.ingestionRun.deleteMany({ where: { source: { key: { in: Object.values(PAST_SOURCE_KEYS) } }, OR: [YEAR, PRESIDENT_YEAR, STATE_YEAR].map((year) => ({ metadata: { path: ['year'], equals: year } })) } });
}
after(async () => {
  if (!skip) await clean();
  await db.$disconnect();
});

test('loading the same past-results file twice changes nothing', { skip }, async () => {
  await clean();
  const file = moved('house-2024', YEAR);
  assert.deepEqual(changes(await load(file)), { inserted: 1254, updated: 0, removed: 0, unchanged: 0 });
  const stored = () => db.historicalResult.findMany({ where: { year: YEAR }, orderBy: { id: 'asc' } });
  const before = await stored();
  const runs = () => db.ingestionRun.count({ where: { metadata: { path: ['year'], equals: YEAR } } });
  const runsBefore = await runs();

  assert.deepEqual(changes(await load(file)), { inserted: 0, updated: 0, removed: 0, unchanged: 1254 });
  assert.deepEqual(await stored(), before, 'not even a timestamp moved');
  assert.equal(await runs(), runsBefore);

  // Every row leads back to its source, its run and its file.
  const row = await db.historicalResult.findFirstOrThrow({ where: { year: YEAR }, include: { source: true, ingestionRun: true, rawArtifact: true } });
  assert.equal(row.source.key, PAST_SOURCE_KEYS.house);
  assert.equal(row.ingestionRun.status, 'SUCCEEDED');
  assert.equal(row.rawArtifact.storageKey, `test:past-results-${YEAR}`);
  assert.equal(row.rawArtifact.sourceUpdatedAt?.toISOString().slice(0, 10), '2025-09-10');

  // A corrected count, a dropped candidate and a new one: only those rows are written.
  if (file.office !== 'house') throw new Error('unreachable');
  const corrected = structuredClone(file);
  const race = corrected.districts['PA-07'][0];
  race.candidates[0].votes! += 5;
  const dropped = race.candidates.pop()!;
  race.candidates.push({ ...dropped, name: 'SOMEONE NEW' });
  const total = rowsOf(corrected).length;
  assert.deepEqual(changes(await load(corrected)), { inserted: 1, updated: 1, removed: 1, unchanged: total - 2 });
  const changed = await db.historicalResult.findFirstOrThrow({ where: { year: YEAR, placeId: 'PA-07', candidateName: race.candidates[0].name } });
  assert.equal(changed.votes, race.candidates[0].votes);
  assert.equal(before.find((item) => item.id === changed.id)?.placeId, 'PA-07', 'a corrected row keeps its id');
  assert.notEqual(changed.ingestionRunId, row.ingestionRunId);
  assert.deepEqual(await storedTotals(db, 'HOUSE', YEAR), totalsOf(rowsOf(corrected)));
});

test('the database adds up to the file, and nothing is written when a load fails halfway', { skip }, async () => {
  const file = moved('president-2020', PRESIDENT_YEAR);
  const result = await load(file);
  assert.equal(result.totals.STATE?.votes, 158_477_710);
  assert.deepEqual(await storedTotals(db, 'PRESIDENT', PRESIDENT_YEAR), result.totals);
  const national = await db.historicalResult.groupBy({ by: ['party'], where: { year: PRESIDENT_YEAR, geography: 'STATE' }, _sum: { votes: true }, orderBy: { party: 'asc' } });
  assert.deepEqual(national.map((row) => [row.party, row._sum.votes]), [['D', 81_264_648], ['R', 74_218_999], ['O', 2_994_063]]);

  // The database refuses the last batch, after the changed rows were already deleted and the first batches written.
  if (file.office !== 'president') throw new Error('unreachable');
  const broken = structuredClone({ ...file, counties: file.counties! });
  for (const state of Object.values(broken.states)) state.votes[0] += 1;
  const last = Object.keys(broken.counties).at(-1)!;
  for (const county of Object.values(broken.counties)) county[0] += 1;
  broken.counties[last][0] = 3_000_000_000;
  await assert.rejects(load(broken));
  assert.deepEqual(await storedTotals(db, 'PRESIDENT', PRESIDENT_YEAR), result.totals);
});

test('a state-only election has its own source, and leaves the county dataset\'s name and version alone', { skip }, async () => {
  await load(moved('president-2020', PRESIDENT_YEAR));
  const file = moved('president-1996', STATE_YEAR);
  const early = (item: PastFile) => importPastResults(db, item, meta.offices.president.earlier, { text: JSON.stringify(item), storageKey: 'test:past-results-early', contentType: 'application/json' });
  const first = await early(file);
  assert.deepEqual(Object.keys(first.totals), ['STATE']);
  assert.deepEqual(changes(await early(file)), { inserted: 0, updated: 0, removed: 0, unchanged: first.read });
  const source = async (year: number) => (await db.historicalResult.findFirstOrThrow({ where: { year }, include: { source: true } })).source;
  assert.deepEqual([(await source(STATE_YEAR)).key, (await source(STATE_YEAR)).homepageUrl], [PAST_SOURCE_KEYS.presidentState, 'https://doi.org/10.7910/DVN/42MVDX']);
  assert.deepEqual([(await source(PRESIDENT_YEAR)).key, (await source(PRESIDENT_YEAR)).homepageUrl], [PAST_SOURCE_KEYS.president, 'https://doi.org/10.7910/DVN/VOQCHQ']);
});
