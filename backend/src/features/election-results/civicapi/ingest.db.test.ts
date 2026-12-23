import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Prisma, PrismaClient } from '@prisma/client';
import { syncBallot } from '../../../services/ballot/ballot-sync.js';
import { parseAggregate } from '../../../services/ballot/civicapi-ballot.js';
import { ballotRaces } from '../../../utils/races.js';
import { ElectionResultsResponseSchema } from '../contracts.js';
import { dbBootstrapPayload, dbCurrentResult, type ReadModelConfig } from '../read-model.js';
import { CivicApiClient } from './client.js';
import { CivicApiIngestor, type IngestorOptions } from './ingestor.js';
import { chooseTierA } from './tiers.js';
import { CertificationInputError, certificationOverview, parseCounts, parseDeadlines, setDeadlines, stateTotals } from '../certification.js';
import { entryHistory, previewEntry, recordEntry, recordFinalRound, undoEntry, type EntryContext } from '../certification-entry.js';
import { holdTestLock, testDatabase } from '../../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// Takes turns with fixture-ingestion.test.ts, which publishes snapshots too: see there.
let unlock = async () => {};
before(async () => { if (testDatabaseUrl) unlock = await holdTestLock(testDatabaseUrl, 'publish-results'); });
after(() => unlock());

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

async function reset(db: PrismaClient) {
  const source = await db.dataSource.findUnique({ where: { key: 'civicapi' } });
  if (!source) return;
  const sourceId = source.id;
  await db.contest.updateMany({ where: { sourceId }, data: { currentSnapshotId: null } });
  await db.raceCall.deleteMany({ where: { sourceId } });
  await db.resultSnapshot.deleteMany({ where: { sourceId } });
  // A race's final round points at its candidates and refuses to let them go first.
  await db.rankedChoiceRound.deleteMany({ where: { contest: { sourceId } } });
  await db.candidacy.deleteMany({ where: { sourceId } });
  await db.contest.deleteMany({ where: { sourceId } });
  await db.reportingUnit.deleteMany({ where: { sourceId } });
  await db.ingestionRun.deleteMany({ where: { sourceId } });
  await db.electionEvent.deleteMany({ where: { sourceId } });
  await db.syncLease.deleteMany({ where: { name: 'results-civicapi' } });
  await db.dataSource.delete({ where: { id: sourceId } });
}

/** What the ballot sync writes, for the fixture races: the source, the event, contests and candidacies. */
async function seedCatalog(db: PrismaClient) {
  const source = await db.dataSource.create({
    data: { key: 'civicapi', name: 'civicAPI', type: 'OTHER', homepageUrl: 'https://civicapi.org', attributionText: 'Results: civicAPI (civicapi.org).', expectedCadenceSeconds: 30, isEnabled: true },
  });
  const event = await db.electionEvent.create({ data: { name: '2026 General Election', electionDate: new Date('2026-11-03T00:00:00Z'), type: 'GENERAL', cycle: 2026, sourceId: source.id, sourceElectionId: '2026-general' } });
  const races = [
    ...parseAggregate(fixture('senate-aggregate.json'), 'SENATE', 2026).races,
    ...parseAggregate(fixture('house-aggregate.trimmed.json'), 'HOUSE', 2026).races,
  ];
  for (const race of races) {
    const contest = await db.contest.create({
      data: {
        electionEventId: event.id, sourceId: source.id, sourceContestId: race.sourceContestId, name: race.name,
        office: race.officeType === 'SENATE' ? 'US_SENATE' : 'US_HOUSE', officeLevel: 'FEDERAL', stateCode: race.state, districtCode: race.district,
      },
    });
    for (const [ballotOrder, candidate] of race.candidates.entries()) {
      const person = await db.person.create({ data: { displayName: candidate.name, normalizedName: candidate.name.toLowerCase() } });
      await db.candidacy.create({
        data: {
          personId: person.id, contestId: contest.id, sourceId: source.id, sourceCandidateId: candidate.sourceCandidateId, ballotName: candidate.name, ballotOrder,
          ballotStatus: candidate.writeIn ? 'WRITE_IN' : 'BALLOT_CONFIRMED', isIncumbent: candidate.isIncumbent,
          fecCandidateId: candidate.name === 'Jon Ossoff' ? 'S8GA00180' : null,
        },
      });
    }
  }
  return source;
}

/** Serves documents by civicAPI race id; `docs` can be swapped between cycles. */
function server(docs: Record<string, unknown>) {
  const requests: string[] = [];
  const options = { useEtags: false };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const id = /\/race\/(\d+)$/.exec(url)?.[1] ?? '';
    requests.push(id);
    if (!(id in docs)) return new Response('{}', { status: 404 });
    // The recorded documents carry no ETag; `useEtags` answers 304 for one the client already has.
    const etag = `"${createHash('sha256').update(JSON.stringify(docs[id])).digest('hex')}"`;
    if (options.useEtags && new Headers(init?.headers).get('if-none-match') === etag) return new Response(null, { status: 304 });
    return new Response(JSON.stringify(docs[id]), { status: 200, headers: { 'content-type': 'application/json', ...(options.useEtags ? { etag } : {}) } });
  }) as typeof fetch;
  return { docs, requests, fetchImpl, options };
}

async function ingestor(db: PrismaClient, fetchImpl: typeof fetch, options: Partial<IngestorOptions>) {
  const client = new CivicApiClient({ baseUrl: 'https://civicapi.example/api/v2', timeoutMs: 5000, maxRps: 10_000, fetchImpl, sleep: async () => {} });
  return new CivicApiIngestor(db, client, {
    cycle: 2026, senateAggregateId: '87528', houseAggregateId: '87524', intervalSeconds: 30, acceptTestData: false,
    artifactDir: await mkdtemp(join(tmpdir(), 'civicapi-artifacts-')), parserVersion: 'civicapi/test',
    tierA: { enabled: true, max: 60, override: ['GA-SEN', 'PA-07'], detailMinIntervalSeconds: 0, detailRefreshSeconds: 600, detailRps: 10_000 },
    ...options,
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded JSON
const live = (body: any): any => ({ ...structuredClone(body), test_data: false, last_updated: "2026-11-04T02:00:00.000Z" });
const readConfig = (showTestData: boolean): ReadModelConfig => ({ mockEnabled: false, enabledProviderKeys: ['civicapi'], staleAfterSeconds: 300, showTestData });

test('civicAPI ingestion: test data is held, rehearsals publish, live numbers replace them, and calls follow the desk', { skip: !testDatabaseUrl }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  try {
    await reset(db);
    const source = await seedCatalog(db);
    const senate = fixture('senate-aggregate.json');
    const house = fixture('house-aggregate.trimmed.json');
    const ga = fixture('race-ga-sen.trimmed.json');
    const pa = fixture('race-pa-07.json');
    const feed = server({ 87528: senate, 87524: house, 87087: ga, 87382: pa });

    // 1. civicAPI serves test data: nothing is published and the source says why.
    const held = await (await ingestor(db, feed.fetchImpl, {})).cycle();
    assert.equal(held.status, 'held');
    assert.equal(await db.resultSnapshot.count({ where: { sourceId: source.id } }), 0);
    const heldSource = await db.dataSource.findUniqueOrThrow({ where: { id: source.id } });
    assert.equal(heldSource.healthStatus, 'NOT_CONFIGURED');
    assert.match(heldSource.coverageDescription ?? '', /test data/);

    // 2. A rehearsal accepts it: tier B from the aggregates, tier A (GA-SEN, PA-07) from detail, with counties.
    const rehearsal = await ingestor(db, feed.fetchImpl, { acceptTestData: true });
    const first = await rehearsal.cycle(new Date('2026-11-04T01:00:00Z'));
    assert.equal(first.status, 'ok', first.message);
    assert.equal(first.published, 45);
    // Tier A detail, plus one call-time lookup per newly called tier B race.
    assert(feed.requests.includes('87087') && feed.requests.includes('87382'));
    assert(first.details >= 2);
    assert.equal(await db.resultSnapshot.count({ where: { sourceId: source.id, isTestData: true } }), 45);
    const gaCall = await db.raceCall.findFirstOrThrow({ where: { contest: { sourceContestId: '87087' }, retractedAt: null } });
    assert.equal(gaCall.calledAt.toISOString(), '2026-10-31T21:30:45.847Z');
    assert.equal(gaCall.calledAtSource, true);
    assert.equal(gaCall.isTestData, true);
    assert.equal((await db.dataSource.findUniqueOrThrow({ where: { id: source.id } })).healthStatus, 'CURRENT');
    const payloads = await readdir(join((rehearsal as unknown as { options: IngestorOptions }).options.artifactDir, 'sha256'));
    assert(payloads.length >= 3 && payloads.every((name) => name.endsWith('.json.gz')));

    // The read model hides test data unless told to show it.
    const contestId = (await db.contest.findFirstOrThrow({ where: { sourceContestId: '87087' } })).id;
    assert.equal((await dbCurrentResult(db, readConfig(false), contestId))?.data, null);
    // Read on election night: the share-counted estimate is served for two days after election day.
    const shown = await dbCurrentResult(db, readConfig(true), contestId, new Date('2026-11-04T01:00:00Z'));
    assert(shown?.data);
    ElectionResultsResponseSchema.parse(shown);
    assert.equal(shown.data.isTestData, true);
    assert.equal(shown.data.reportingUnitResults.length, 6);
    assert.equal(shown.data.reportingUnitResults[0].reportingUnit.countyFips?.length, 5);
    assert.equal(shown.data.reportingProgress.estimatedPercentage, 99.3);
    assert.equal(shown.data.calls?.[0].kind, 'WINNER');
    assert.equal(shown.data.candidates.find((candidate) => candidate.displayName === 'Jon Ossoff')?.fecCandidateId, 'S8GA00180');
    const lean = await dbBootstrapPayload(db, readConfig(true), new Date(), { includeUnits: false });
    const leanGa = lean?.data.results.find((item) => item.data?.contest.id === contestId);
    assert.equal(leanGa?.data?.reportingUnitResults.length, 0);
    assert.equal(leanGa?.data?.totalVotes, shown.data.totalVotes);
    // Read after election night, the estimate is dropped and finalStatus says where the race stands.
    const later = await dbCurrentResult(db, readConfig(true), contestId, new Date('2026-11-12T20:00:00Z'));
    assert.equal(later?.data?.reportingProgress.estimatedPercentage, null);
    assert(later?.meta.limitations.some((line) => line.includes('not shown after election night')));

    // 3. The same numbers again write nothing.
    const again = await rehearsal.cycle(new Date('2026-11-04T01:00:30Z'));
    assert.equal(again.published, 0);
    assert.equal(await db.resultSnapshot.count({ where: { sourceId: source.id } }), 45);

    // 4. Live numbers: the rehearsal is removed, then live snapshots and calls are written.
    feed.docs[87528] = live(senate);
    feed.docs[87524] = live(house);
    feed.docs[87087] = live(ga);
    feed.docs[87382] = live(pa);
    const liveRun = await ingestor(db, feed.fetchImpl, {});
    const firstLive = await liveRun.cycle(new Date('2026-11-04T02:00:00Z'));
    assert.equal(firstLive.status, 'ok', firstLive.message);
    assert.equal(await db.resultSnapshot.count({ where: { sourceId: source.id, isTestData: true } }), 0);
    assert.equal(await db.raceCall.count({ where: { sourceId: source.id, isTestData: true } }), 0);
    assert.equal(await db.resultSnapshot.count({ where: { sourceId: source.id, publicationStatus: 'PUBLISHED' } }), 45);
    const liveGa = await dbCurrentResult(db, readConfig(false), contestId);
    assert(liveGa?.data);
    assert.equal(liveGa.data.isTestData, false);
    assert.equal(liveGa.meta.dataMode, 'LIVE');

    // 5. A moved count publishes one new snapshot and supersedes the old one; a new candidate is added unconfirmed.
    const moved = live(senate);
    (moved.region_results as Record<string, { candidates: Array<Record<string, unknown>> }>).me.candidates.push({ name: 'New Person', candidate_id: 999001, party: 'Independent', votes: 10, percent: 0.1 });
    (moved.region_results as Record<string, { candidates: Array<Record<string, unknown>> }>).me.candidates[0].votes = 12345;
    moved.last_updated = '2026-11-04T02:00:30.000Z';
    feed.docs[87528] = moved;
    const second = await liveRun.cycle(new Date('2026-11-04T02:00:30Z'));
    assert.equal(second.published, 1);
    const meContest = await db.contest.findFirstOrThrow({ where: { sourceId: source.id, stateCode: 'ME', office: 'US_SENATE' } });
    assert.equal(await db.resultSnapshot.count({ where: { contestId: meContest.id, publicationStatus: 'SUPERSEDED' } }), 1);
    assert.equal((await db.candidacy.findFirstOrThrow({ where: { contestId: meContest.id, sourceCandidateId: '999001' } })).ballotStatus, 'UNCONFIRMED');
    assert(await db.ingestionError.findFirst({ where: { code: 'RESULTS_WARNING', message: { contains: 'New Person' } } }));

    // 6. A call missing from one document stays; missing from two in a row it is retracted, never deleted.
    const uncalled = structuredClone(moved);
    for (const candidate of (uncalled.region_results as Record<string, { candidates: Array<Record<string, unknown>> }>).fl.candidates) candidate.winner = false;
    uncalled.last_updated = '2026-11-04T02:01:00.000Z';
    feed.docs[87528] = uncalled;
    const flContest = await db.contest.findFirstOrThrow({ where: { sourceId: source.id, stateCode: 'FL', office: 'US_SENATE' } });
    await liveRun.cycle(new Date('2026-11-04T02:01:00Z'));
    assert.equal(await db.raceCall.count({ where: { contestId: flContest.id, retractedAt: null } }), 1);
    const retracted = await liveRun.cycle(new Date('2026-11-04T02:01:30Z'));
    assert(retracted.calls.some((line) => line.startsWith('FL-SEN') && line.includes('retracted')));
    assert.equal(await db.raceCall.count({ where: { contestId: flContest.id, retractedAt: null } }), 0);
    assert.equal(await db.raceCall.count({ where: { contestId: flContest.id } }), 1);

    // 6b. After a restart ME-SEN gets county detail (tier B to A), and its detail document is older than the
    // aggregate snapshot it has. It keeps its numbers, and that is a warning, not a failed race.
    const meDetail = {
      ...structuredClone((uncalled.region_results as Record<string, Record<string, unknown>>).me),
      test_data: false, last_updated: '2026-11-04T01:59:00.000Z', called_at: null, region_results: {},
    };
    feed.docs[meContest.sourceContestId!] = meDetail;
    const restarted = await ingestor(db, feed.fetchImpl, {
      tierA: { enabled: true, max: 60, override: ['GA-SEN', 'PA-07', 'ME-SEN'], detailMinIntervalSeconds: 0, detailRefreshSeconds: 600, detailRps: 10_000 },
    });
    const meBefore = (await db.contest.findUniqueOrThrow({ where: { id: meContest.id } })).currentSnapshotId;
    const switched = await restarted.cycle(new Date('2026-11-04T02:01:45Z'));
    assert.equal(switched.status, 'ok', switched.message);
    assert.equal(switched.rejected, 0);
    assert.equal((await db.contest.findUniqueOrThrow({ where: { id: meContest.id } })).currentSnapshotId, meBefore);
    assert(await db.ingestionError.findFirst({ where: { code: 'RESULTS_WARNING', message: { contains: 'ME-SEN: kept its aggregate snapshot' } } }));
    assert.equal((await db.dataSource.findUniqueOrThrow({ where: { id: source.id } })).healthStatus, 'CURRENT');
    delete feed.docs[meContest.sourceContestId!];

    // 7. A race missing from the catalog is rejected and logged; the others still publish.
    const extra = structuredClone(uncalled);
    (extra.region_results as Record<string, Record<string, unknown>>).me.election_id = 123456789;
    (extra.region_results as Record<string, { candidates: Array<Record<string, unknown>> }>).ga.candidates[0].votes = 1;
    feed.docs[87528] = extra;
    const partial = await liveRun.cycle(new Date('2026-11-04T02:02:00Z'));
    assert.equal(partial.rejected, 1);
    assert(await db.ingestionError.findFirst({ where: { code: 'RACE_REJECTED', recordKey: 'ME-SEN' } }));
    assert.equal((await db.dataSource.findUniqueOrThrow({ where: { id: source.id } })).healthStatus, 'DEGRADED');

    // 8. A second ingestor started by mistake skips while the lease is held.
    const token = await db.syncLease.create({ data: { name: 'results-civicapi', token: 'other', expiresAt: new Date(Date.now() + 60_000) } });
    assert.equal((await liveRun.cycle()).status, 'skipped');
    await db.syncLease.delete({ where: { name: token.name } });

    // 9. Three failed cycles in a row mark the source unavailable.
    const down = await ingestor(db, (async () => new Response('down', { status: 503 })) as unknown as typeof fetch, {});
    for (let i = 0; i < 3; i++) assert.equal((await down.cycle()).status, 'failed');
    assert.equal((await db.dataSource.findUniqueOrThrow({ where: { id: source.id } })).healthStatus, 'UNAVAILABLE');
  } finally {
    if (!process.env.KEEP_CIVICAPI_TEST_ROWS) await reset(db).catch(() => {});
    await db.$disconnect();
  }
});

test('tier A comes from the Kalshi hour at or before CIVICAPI_TIER_A_AS_OF, so restarts agree', { skip: !testDatabaseUrl }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const early = new Date('2030-01-01T05:00:00Z');
  const late = new Date('2030-01-01T07:00:00Z');
  const marketIds = ['TIERTEST-GA', 'TIERTEST-PA07'];
  try {
    const source = await db.dataSource.upsert({
      where: { key: 'kalshi-tier-test' },
      create: { key: 'kalshi-tier-test', name: 'Kalshi tier test', type: 'OTHER', attributionText: 'test', isEnabled: false },
      update: {},
    });
    const row = (market: string, stateCode: string, districtCode: string | null, price: number, capturedHour: Date) => ({
      sourceId: source.id, provider: 'KALSHI' as const, scope: districtCode ? 'HOUSE_DISTRICT' as const : 'STATE_SENATE' as const,
      sourceEventId: market, sourceMarketId: market, outcome: 'yes', stateCode, districtCode, priceType: 'MIDPOINT' as const,
      price, capturedHour, fetchedAt: capturedHour,
    });
    await db.marketSnapshot.deleteMany({ where: { sourceMarketId: { in: marketIds } } });
    await db.marketSnapshot.createMany({
      data: [
        // Before the cutoff GA-SEN is close and PA-07 is not; on the night (later) it is the other way round.
        row(marketIds[0], 'GA', null, 0.55, early), row(marketIds[1], 'PA', '07', 0.95, early),
        row(marketIds[0], 'GA', null, 0.97, late), row(marketIds[1], 'PA', '07', 0.6, late),
      ],
    });
    const asOf = await chooseTierA(db, { max: 60, override: [], asOf: new Date('2030-01-01T06:30:00Z') });
    assert.deepEqual(asOf.labels, ['GA-SEN']);
    assert.match(asOf.reason, /2030-01-01T05:00:00/);
    assert.deepEqual((await chooseTierA(db, { max: 60, override: [], asOf: null })).labels, ['PA-07']);
    // With no prices at or before the cutoff, the latest hour is used.
    assert.deepEqual((await chooseTierA(db, { max: 60, override: [], asOf: new Date('1990-01-01T00:00:00Z') })).labels, ['PA-07']);
    assert.deepEqual((await chooseTierA(db, { max: 60, override: ['pa-7', 'ga-sen'], asOf: null })).labels, ['PA-07', 'GA-SEN']);
  } finally {
    await db.marketSnapshot.deleteMany({ where: { sourceMarketId: { in: marketIds } } }).catch(() => {});
    await db.dataSource.deleteMany({ where: { key: 'kalshi-tier-test' } }).catch(() => {});
    await db.$disconnect();
  }
});

test('aggregates whose last_updated stands still keep publishing, stamped with the cycle; stale copies are rejected; the tier A brake publishes', { skip: !testDatabaseUrl }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  try {
    await reset(db);
    const source = await seedCatalog(db);
    // On Nov 3 both aggregates read last_updated Oct 23 while detail documents were current.
    const frozen = '2026-10-23T15:37:21.863Z';
    const at = (body: unknown, lastUpdated: string) => ({ ...live(body), last_updated: lastUpdated });
    type Regions = Record<string, { candidates: Array<Record<string, unknown>> }>;
    const senate = at(fixture('senate-aggregate.json'), frozen);
    const feed = server({
      87528: senate, 87524: at(fixture('house-aggregate.trimmed.json'), frozen),
      87087: at(fixture('race-ga-sen.trimmed.json'), '2026-11-04T01:30:00.000Z'), 87382: at(fixture('race-pa-07.json'), '2026-11-04T01:30:00.000Z'),
    });
    const contest = (sourceContestId: string) => db.contest.findFirstOrThrow({ where: { sourceId: source.id, sourceContestId }, include: { currentSnapshot: { include: { rawArtifact: true } } } });
    const meId = (senate.region_results as Record<string, { election_id: number }>).me.election_id.toString();

    const run = await ingestor(db, feed.fetchImpl, {});
    const t1 = new Date('2026-11-04T02:00:00Z');
    assert.equal((await run.cycle(t1)).published, 45);
    const me1 = await contest(meId);
    assert.equal(me1.currentSnapshot?.sourceUpdatedAt?.toISOString(), t1.toISOString());
    assert.equal(me1.currentSnapshot?.rawArtifact?.sourceUpdatedAt?.toISOString(), frozen);
    // Tier A keeps the race's own time from its detail document.
    assert.equal((await contest('87087')).currentSnapshot?.sourceUpdatedAt?.toISOString(), '2026-11-04T01:30:00.000Z');

    // 1. A moved count publishes although last_updated has not moved, and its "as of" time is that cycle's.
    const moved = structuredClone(senate);
    (moved.region_results as Regions).me.candidates[0].votes = 54321;
    feed.docs[87528] = moved;
    const t2 = new Date('2026-11-04T02:00:30Z');
    const second = await run.cycle(t2);
    assert.equal(second.published, 1);
    assert.equal(second.rejected, 0);
    assert.equal((await contest(meId)).currentSnapshot?.sourceUpdatedAt?.toISOString(), t2.toISOString());
    const shown = await dbCurrentResult(db, readConfig(false), me1.id);
    assert.equal(shown?.data?.updatedAt, t2.toISOString());

    // 2. A stale copy (older last_updated than the document behind the current snapshot) is still rejected.
    const stale = structuredClone(senate);
    stale.last_updated = '2026-10-22T00:00:00.000Z';
    (stale.region_results as Regions).me.candidates[0].votes = 11;
    feed.docs[87528] = stale;
    const third = await run.cycle(new Date('2026-11-04T02:01:00Z'));
    assert.equal(third.rejected, 1);
    assert(await db.ingestionError.findFirst({ where: { code: 'RACE_REJECTED', recordKey: 'ME-SEN', message: { contains: 'older' } } }));
    assert.equal((await contest(meId)).currentSnapshot?.sourceUpdatedAt?.toISOString(), t2.toISOString());

    // 3. County detail switched off (the database-size brake, or a race demoted after failed details): the race's
    // next change publishes from the aggregate, although the aggregate's last_updated is older than its detail's.
    const gaMoved = structuredClone(moved);
    (gaMoved.region_results as Regions).ga.candidates[0].votes = 777777;
    feed.docs[87528] = gaMoved;
    const braked = await ingestor(db, feed.fetchImpl, { tierA: { enabled: false, max: 60, override: [], detailMinIntervalSeconds: 0, detailRefreshSeconds: 600, detailRps: 10_000 } });
    const t4 = new Date('2026-11-04T02:01:30Z');
    const fourth = await braked.cycle(t4);
    assert.equal(fourth.rejected, 0, fourth.message);
    const ga = await contest('87087');
    assert.equal(ga.currentSnapshot?.sourceUpdatedAt?.toISOString(), t4.toISOString());
    assert.equal(await db.candidateVote.count({ where: { snapshotId: ga.currentSnapshotId!, votes: 777777 } }), 1);
  } finally {
    if (!process.env.KEEP_CIVICAPI_TEST_ROWS) await reset(db).catch(() => {});
    await db.$disconnect();
  }
});

test('one aggregate failing does not hold back the other chamber; both failing fails the cycle', { skip: !testDatabaseUrl }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  try {
    await reset(db);
    const source = await seedCatalog(db);
    const senate = live(fixture('senate-aggregate.json'));
    const feed = server({ 87528: senate, 87524: live(fixture('house-aggregate.trimmed.json')), 87087: live(fixture('race-ga-sen.trimmed.json')), 87382: live(fixture('race-pa-07.json')) });
    const down = new Set<string>(['87528']);
    const fetchImpl = (async (url: string) => {
      const id = /\/race\/(\d+)$/.exec(url)?.[1] ?? '';
      return down.has(id) ? new Response('Bad Gateway', { status: 502 }) : feed.fetchImpl(url);
    }) as unknown as typeof fetch;
    const meId = (senate.region_results as Record<string, { election_id: number }>).me.election_id.toString();
    const snapshotOf = async (sourceContestId: string) => (await db.contest.findFirstOrThrow({ where: { sourceId: source.id, sourceContestId } })).currentSnapshotId;
    const run = await ingestor(db, fetchImpl, {});

    // 1. The Senate aggregate answers 502: House races still publish, Senate races wait, and the source says so.
    const partial = await run.cycle(new Date('2026-11-04T02:00:00Z'));
    assert.equal(partial.status, 'ok', partial.message);
    assert.match(partial.message, /Senate aggregate: .*502/);
    assert(partial.published > 0);
    assert.notEqual(await snapshotOf('87382'), null);
    assert.equal(await snapshotOf(meId), null);
    assert.equal((await db.dataSource.findUniqueOrThrow({ where: { id: source.id } })).healthStatus, 'DEGRADED');
    assert(await db.ingestionError.findFirst({ where: { code: 'RESULTS_WARNING', message: { contains: 'Senate aggregate' } } }));

    // 2. It answers again: the Senate publishes and the source is current.
    down.clear();
    const back = await run.cycle(new Date('2026-11-04T02:00:30Z'));
    assert.equal(back.status, 'ok', back.message);
    assert.notEqual(await snapshotOf(meId), null);
    assert.equal((await db.dataSource.findUniqueOrThrow({ where: { id: source.id } })).healthStatus, 'CURRENT');

    // 3. Both down: the cycle fails, and three in a row mark the source unavailable.
    down.add('87528').add('87524');
    for (let i = 0; i < 3; i++) assert.equal((await run.cycle(new Date(`2026-11-04T02:0${1 + i}:00Z`))).status, 'failed');
    assert.equal((await db.dataSource.findUniqueOrThrow({ where: { id: source.id } })).healthStatus, 'UNAVAILABLE');
  } finally {
    if (!process.env.KEEP_CIVICAPI_TEST_ROWS) await reset(db).catch(() => {});
    await db.$disconnect();
  }
});

test('finals pass: every race from detail with counties, after night aggregates stamped later; unchanged writes nothing; failures and certified states', { skip: !testDatabaseUrl }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  try {
    await reset(db);
    const source = await seedCatalog(db);
    const senate = live(fixture('senate-aggregate.json'));
    const house = live(fixture('house-aggregate.trimmed.json'));
    const feed = server({ 87528: senate, 87524: house });

    // Election night: every race from the aggregates, stamped with the cycle (Nov 4, 02:00).
    const night = await ingestor(db, feed.fetchImpl, { tierA: { enabled: false, max: 0, override: [], detailMinIntervalSeconds: 0, detailRefreshSeconds: 600, detailRps: 10_000 } });
    const nightCycle = await night.cycle(new Date('2026-11-04T02:00:00Z'));
    assert.equal(nightCycle.status, 'ok', nightCycle.message);
    const races = nightCycle.published;
    assert.equal(races, 45);

    // After the election: a detail document per race, whose last_updated (Nov 4, 01:00) is older than the night's
    // cycle stamp. GA-SEN has its real counties; the others are their aggregate rows with no counties.
    const regions = [
      ...Object.values(senate.region_results as Record<string, Record<string, unknown>>),
      ...Object.values(house.region_results as Record<string, Record<string, unknown>>),
    ];
    for (const region of regions) {
      feed.docs[String(region.election_id)] = { ...structuredClone(region), test_data: false, last_updated: '2026-11-04T01:00:00.000Z', called_at: null, region_results: {} };
    }
    feed.docs[87087] = { ...live(fixture('race-ga-sen.trimmed.json')), last_updated: '2026-11-04T01:00:00.000Z' };
    const stored: string[] = [];
    const artifactStore = { describe: 'memory', async put(name: string) { stored.push(name); return `bucket:raw/civicapi/${name}`; } };
    const finals = await ingestor(db, feed.fetchImpl, { artifactStore, tierA: { enabled: false, max: 0, override: [], detailMinIntervalSeconds: 0, detailRefreshSeconds: 600, detailRps: 10_000 } });
    const first = await finals.finalsPass();
    assert.equal(first.status, 'ok', first.message);
    assert.equal(first.races, races);
    assert.equal(first.published, races, first.message);
    assert.equal(first.failures.length, 0, first.message);
    const gaContest = await db.contest.findFirstOrThrow({ where: { sourceContestId: '87087' }, include: { currentSnapshot: { include: { rawArtifact: true } } } });
    assert(gaContest.currentSnapshot);
    // Stamped with the pass, not the document's last_updated, so it replaces the night's snapshot.
    assert(gaContest.currentSnapshot.sourceUpdatedAt! > new Date('2026-11-04T02:00:00Z'));
    // The race-level row plus its 6 counties.
    assert.equal(await db.contestMetric.count({ where: { snapshotId: gaContest.currentSnapshot.id } }), 7);
    // A race whose finals document only adds counties (same totals) keeps the time its count last changed.
    const me = await db.contest.findFirstOrThrow({ where: { sourceId: source.id, stateCode: 'FL', office: 'US_SENATE' }, include: { currentSnapshot: true } });
    assert.equal(me.currentSnapshot?.countChangedAt?.toISOString(), '2026-11-04T02:00:00.000Z');
    const meResult = await dbCurrentResult(db, readConfig(false), me.id, new Date('2026-11-12T20:00:00Z'));
    assert.equal(meResult?.data?.finalStatus?.status, 'STABLE');
    assert.equal(meResult?.data?.finalStatus?.label, 'Unofficial · no change since Nov 3');
    // Source documents went to the store, not the disk.
    assert(stored.length >= races && stored.every((name) => name.startsWith('sha256/')));
    assert.match(gaContest.currentSnapshot.rawArtifact!.storageKey, /^bucket:raw\/civicapi\/sha256\//);

    // The same numbers again write nothing, though last_updated moves on every request.
    for (const doc of Object.values(feed.docs) as Array<Record<string, unknown>>) doc.last_updated = '2026-11-12T18:00:00.000Z';
    const snapshots = await db.resultSnapshot.count({ where: { sourceId: source.id } });
    const second = await finals.finalsPass();
    assert.equal(second.published, 0, second.message);
    assert.equal(second.unchanged, races);
    assert.equal(await db.resultSnapshot.count({ where: { sourceId: source.id } }), snapshots);

    // A race civicAPI fails keeps its numbers and is listed; the rest are read.
    const paId = (await db.contest.findFirstOrThrow({ where: { sourceId: source.id, stateCode: 'PA', districtCode: '07' } })).sourceContestId!;
    const paDoc = feed.docs[paId];
    delete feed.docs[paId];
    const failed = await finals.finalsPass();
    assert.equal(failed.status, 'ok');
    assert.deepEqual(failed.failures.map((failure) => failure.label), ['PA-07']);
    assert.equal((await db.ingestionRun.findFirstOrThrow({ where: { sourceId: source.id }, orderBy: { startedAt: 'desc' } })).status, 'PARTIAL');
    feed.docs[paId] = paDoc;

    // A state whose certification is recorded is skipped, unless the pass names it.
    await db.certificationEvent.create({
      data: { contestId: gaContest.id, sourceId: source.id, type: 'CERTIFIED', certification: 'CERTIFIED', effectiveAt: new Date('2026-11-20T00:00:00Z'), sourceUrl: 'https://sos.ga.gov/' },
    });
    const skipping = await finals.finalsPass();
    assert.equal(skipping.certifiedSkipped, 1);
    assert.equal(skipping.races, races - 1);
    const named = await finals.finalsPass({ states: ['ga'] });
    // GA-SEN and GA-13.
    assert.equal(named.races, 2);
    assert.equal(named.certifiedSkipped, 0);
  } finally {
    if (!process.env.KEEP_CIVICAPI_TEST_ROWS) await reset(db).catch(() => {});
    await db.$disconnect();
  }
});

const noTierA = { enabled: false, max: 0, override: [], detailMinIntervalSeconds: 0, detailRefreshSeconds: 600, detailRps: 10_000 };
const entryContext = async (now: string): Promise<EntryContext> => ({ by: 'test-editor', now: new Date(now), store: { artifactDir: await mkdtemp(join(tmpdir(), 'certification-')) } });

/** Election night from the aggregates, then one detail document per race (GA-SEN with counties), ready for finals passes. */
async function lockedRecord(db: PrismaClient) {
  const source = await seedCatalog(db);
  const senate = live(fixture('senate-aggregate.json'));
  const house = live(fixture('house-aggregate.trimmed.json'));
  const feed = server({ 87528: senate, 87524: house });
  for (const region of [...Object.values(senate.region_results), ...Object.values(house.region_results)] as Array<Record<string, unknown>>) {
    feed.docs[String(region.election_id)] = { ...structuredClone(region), test_data: false, last_updated: '2026-11-04T01:00:00.000Z', called_at: null, region_results: {} };
  }
  feed.docs[87087] = { ...live(fixture('race-ga-sen.trimmed.json')), last_updated: '2026-11-04T01:00:00.000Z' };
  const finals = await ingestor(db, feed.fetchImpl, { tierA: noTierA });
  const night = await finals.cycle(new Date('2026-11-04T02:00:00Z'));
  assert.equal(night.status, 'ok', night.message);
  const pass = await finals.finalsPass();
  assert.equal(pass.failures.length, 0, pass.message);
  // Passes stamp snapshots with the real clock; entries below are dated after it whatever day the tests run.
  await db.resultSnapshot.updateMany({ where: { sourceId: source.id }, data: { sourceUpdatedAt: new Date('2026-11-12T12:00:00Z') } });
  const contest = (stateCode: string, office = 'US_SENATE') => db.contest.findFirstOrThrow({ where: { sourceId: source.id, stateCode, office }, include: { candidacies: true, currentSnapshot: { include: { candidateVotes: true } } } });
  return { source, feed, finals, contest };
}

async function withDatabase(run: (db: PrismaClient) => Promise<void>) {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  try {
    await reset(db);
    await db.certificationDeadline.deleteMany({});
    await run(db);
  } finally {
    await db.certificationDeadline.deleteMany({}).catch(() => {});
    if (!process.env.KEEP_CIVICAPI_TEST_ROWS) await reset(db).catch(() => {});
    await db.$disconnect();
  }
}
const GA_PAGE = 'https://sos.ga.gov/election-results';

test('certifying a state as counted publishes a snapshot per race, keeps the old ones, and undoing it appends', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { source, finals, feed, contest } = await lockedRecord(db);
  const read = (id: string) => dbCurrentResult(db, readConfig(false), id, new Date('2026-12-10T20:00:00Z'));
  const before = await contest('GA');
  const beforeResult = await read(before.id);
  const versionBefore = (await dbBootstrapPayload(db, readConfig(false)))!.data.manifest.version;

  // The preview covers both Georgia races and writes nothing.
  const input = { state: 'ga', type: 'CERTIFIED' as const, effectiveAt: '2026-11-20', sourceUrl: GA_PAGE };
  const preview = await previewEntry(db, input);
  assert.deepEqual(preview.races.map((race) => [race.race, race.included, race.countsFrom]).sort(), [['GA-13', true, 'AS_COUNTED'], ['GA-SEN', true, 'AS_COUNTED']]);
  assert(preview.races.every((race) => race.candidates.every((candidate) => candidate.change === 0)));
  assert.equal(await db.certificationEvent.count({ where: { sourceId: source.id } }), 0);
  const expected = Object.fromEntries(preview.races.map((race) => [race.contestId, race.snapshotId!]));

  // A count that moved after the preview is refused, and no race of the state is written.
  await assert.rejects(recordEntry(db, input, await entryContext('2026-12-01T15:00:00Z'), { ...expected, [before.id]: 'older' }), /GA-SEN: changed since the preview/);
  assert.equal(await db.certificationEvent.count({ where: { sourceId: source.id } }), 0);

  const recorded = await recordEntry(db, input, await entryContext('2026-12-01T15:00:00Z'), expected);
  assert.deepEqual(recorded.races.sort(), ['GA-13', 'GA-SEN']);
  const after = await contest('GA');
  assert.notEqual(after.currentSnapshotId, before.currentSnapshotId);
  assert.equal(after.currentSnapshot?.certification, 'CERTIFIED');
  const old = await db.resultSnapshot.findUniqueOrThrow({ where: { id: before.currentSnapshotId! }, include: { candidateVotes: true } });
  assert.equal(old.publicationStatus, 'SUPERSEDED');
  assert.equal(old.candidateVotes.length, before.currentSnapshot!.candidateVotes.length);
  // Counties come along with the race total.
  assert.equal(after.currentSnapshot!.candidateVotes.length, old.candidateVotes.length);

  const certified = await read(before.id);
  ElectionResultsResponseSchema.parse(certified);
  assert.equal(certified?.data?.certificationState, 'CERTIFIED');
  assert.equal(certified?.data?.status, 'COMPLETE');
  assert.equal(certified?.meta.responseStatus, 'AVAILABLE');
  assert.equal(certified?.data?.finalStatus?.label, 'Certified Nov 20');
  assert.equal(certified?.data?.finalStatus?.sourceUrl, GA_PAGE);
  assert.equal(certified?.data?.certification?.countsFrom, 'AS_COUNTED');
  assert.equal(certified?.data?.certification?.lastUnofficial.snapshotId, before.currentSnapshotId);
  assert.equal(certified?.data?.certification?.totalChange, 0);
  assert.deepEqual(certified?.data?.candidateResults.map((row) => row.votes), beforeResult?.data?.candidateResults.map((row) => row.votes));
  // The count did not change, so "last changed" does not move.
  assert.equal(certified?.data?.finalStatus?.lastChangedAt, beforeResult?.data?.finalStatus?.lastChangedAt);
  // The bootstrap says the same, and its version moves.
  const bootstrap = (await dbBootstrapPayload(db, readConfig(false), new Date('2026-12-10T20:00:00Z'), { includeUnits: false }))!;
  const inBootstrap = bootstrap.data.results.find((item) => item.data?.contest.id === before.id);
  assert.equal(inBootstrap?.data?.finalStatus?.label, 'Certified Nov 20');
  assert.equal(inBootstrap?.data?.certification?.sourceUrl, GA_PAGE);
  assert.notEqual(bootstrap.data.manifest.version, versionBefore);

  // Certifying the state again finds nothing left to do.
  await assert.rejects(recordEntry(db, input, await entryContext('2026-12-01T16:00:00Z')), /Already certified Nov 20, 2026/);

  // The feed moves after the certification: the certified count stays, whether the pass skips the state or names it.
  const changed = feed.docs[87087] as { candidates: Array<{ votes: number }> };
  changed.candidates[0].votes += 500;
  assert.equal((await finals.finalsPass()).certifiedSkipped, 2);
  const named = await finals.finalsPass({ states: ['GA'] });
  assert.equal(named.published, 0, named.message);
  assert.equal(named.failures.length, 0, named.message);
  assert.equal((await contest('GA')).currentSnapshotId, after.currentSnapshotId);
  assert.equal(await db.ingestionError.count({ where: { ingestionRun: { sourceId: source.id }, message: { contains: 'GA-SEN: certified' } } }), 1);

  // Undone: an entry and a snapshot are added, the earlier ones stay, and the race reads as it did.
  const snapshots = await db.resultSnapshot.count({ where: { contestId: before.id } });
  await undoEntry(db, { state: 'GA', entryId: recorded.entryId, notes: 'Wrong state' }, await entryContext('2026-12-02T15:00:00Z'));
  assert.equal(await db.certificationEvent.count({ where: { contestId: before.id } }), 2);
  assert.equal(await db.resultSnapshot.count({ where: { contestId: before.id } }), snapshots + 1);
  const undone = await read(before.id);
  ElectionResultsResponseSchema.parse(undone);
  assert.equal(undone?.data?.certificationState, 'UNOFFICIAL');
  assert.equal(undone?.data?.certification, undefined);
  assert.equal(undone?.data?.finalStatus?.label, beforeResult?.data?.finalStatus?.label);
  assert.deepEqual(undone?.data?.candidateResults.map((row) => row.votes), beforeResult?.data?.candidateResults.map((row) => row.votes));
  const history = await entryHistory(db, 'GA');
  assert.deepEqual(history.map((entry) => [entry.action, entry.by, entry.undone.length]), [['UNDO', 'test-editor', 0], ['RECORD', 'test-editor', 2]]);
  await assert.rejects(undoEntry(db, { state: 'GA', entryId: recorded.entryId }, await entryContext('2026-12-02T15:10:00Z')), /already undone/);

  // Entered again with an earlier date than the one undone, the new entry stands.
  await recordEntry(db, { ...input, effectiveAt: '2026-11-18' }, await entryContext('2026-12-02T16:00:00Z'));
  assert.equal((await read(before.id))?.data?.finalStatus?.label, 'Certified Nov 18');
}));

test('certified counts that differ: the change per candidate, a recount that reopens the count, and certifying again', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { finals, feed, contest } = await lockedRecord(db);
  const read = (id: string) => dbCurrentResult(db, readConfig(false), id, new Date('2026-12-20T20:00:00Z'));
  const ga = await contest('GA');
  const locked = (await stateTotals(db, 'GA')).find((race) => race.race === 'GA-SEN')!;
  const [first, ...others] = locked.candidates;
  const counts = (extra: number) => [{ race: 'GA-SEN', totalVotes: locked.totalVotes! + extra, votes: [{ candidacyId: first.candidacyId, votes: first.votes + extra }, ...others.map(({ candidacyId, votes }) => ({ candidacyId, votes }))] }];
  const input = { state: 'GA', type: 'CERTIFIED' as const, effectiveAt: '2026-11-20', sourceUrl: GA_PAGE };

  const preview = await previewEntry(db, { ...input, counts: counts(120) });
  const gaSen = preview.races.find((race) => race.race === 'GA-SEN')!;
  assert.equal(gaSen.countsFrom, 'STATE');
  assert.deepEqual(gaSen.candidates.map((candidate) => candidate.change), [120, ...others.map(() => 0)]);
  const certifiedEntry = await recordEntry(db, { ...input, counts: counts(120) }, await entryContext('2026-12-01T15:00:00Z'));
  const certified = await read(ga.id);
  ElectionResultsResponseSchema.parse(certified);
  assert.equal(certified?.data?.totalVotes, locked.totalVotes! + 120);
  assert.equal(certified?.data?.certification?.countsFrom, 'STATE');
  assert.equal(certified?.data?.certification?.totalChange, 120);
  assert.deepEqual(certified?.data?.certification?.candidates.map((row) => [row.lastUnofficialVotes, row.change]), [[first.votes, 120], ...others.map((row) => [row.votes, 0])]);
  assert.equal(certified?.data?.finalStatus?.lastChangedAt, '2026-11-20T17:00:00.000Z');
  // The entry covers the race, not its counties.
  assert.equal(certified?.data?.reportingUnitResults.length, 6);
  assert(certified?.data?.reportingUnitResults.every((unit) => unit.certificationState === 'UNOFFICIAL'));
  assert(certified?.meta.limitations.some((text) => /may not add up/.test(text)));

  // A recount after certification: no longer certified, the same numbers, and an unchanged feed publishes nothing.
  const recount = await recordEntry(db, { state: 'GA', type: 'RECOUNT_STARTED', races: ['GA-SEN'], effectiveAt: '2026-11-25', sourceUrl: GA_PAGE }, await entryContext('2026-12-02T15:00:00Z'));
  const reopened = await read(ga.id);
  assert.equal(reopened?.data?.finalStatus?.status, 'RECOUNT');
  assert.equal(reopened?.data?.certificationState, 'UNOFFICIAL');
  assert.equal(reopened?.data?.totalVotes, locked.totalVotes! + 120);
  assert.equal((await finals.finalsPass({ states: ['GA'] })).published, 0);
  // Georgia's other race stays certified, and certifying the state leaves the recount out.
  assert.match((await previewEntry(db, { ...input, effectiveAt: '2026-11-27' })).races.find((race) => race.race === 'GA-SEN')!.reason!, /Still in a recount/);

  // Only the latest entry comes off; undoing the recount brings the certified numbers back.
  await assert.rejects(undoEntry(db, { state: 'GA', entryId: certifiedEntry.entryId, race: 'GA-SEN' }, await entryContext('2026-12-02T16:00:00Z')), /undo the later entry first/);
  await undoEntry(db, { state: 'GA', entryId: recount.entryId }, await entryContext('2026-12-02T16:00:00Z'));
  const back = await read(ga.id);
  assert.equal(back?.data?.finalStatus?.label, 'Certified Nov 20');
  assert.equal(back?.data?.certification?.countsFrom, 'STATE');
  assert.equal(back?.data?.certification?.totalChange, 120);

  // Recounted for real: the feed's new count publishes, then the state certifies it.
  await recordEntry(db, { state: 'GA', type: 'RECOUNT_STARTED', races: ['GA-SEN'], effectiveAt: '2026-11-26', sourceUrl: GA_PAGE }, await entryContext('2026-12-03T15:00:00Z'));
  (feed.docs[87087] as { candidates: Array<{ votes: number }> }).candidates[0].votes += 70;
  await db.resultSnapshot.updateMany({ where: { contestId: ga.id }, data: { sourceUpdatedAt: new Date('2026-11-13T12:00:00Z') } });
  assert.equal((await finals.finalsPass({ states: ['GA'] })).published, 1);
  await recordEntry(db, { state: 'GA', type: 'CERTIFIED', races: ['GA-SEN'], effectiveAt: '2026-12-04', sourceUrl: GA_PAGE }, await entryContext('2026-12-05T15:00:00Z'));
  const again = await read(ga.id);
  assert.equal(again?.data?.finalStatus?.label, 'Certified Dec 4');
  assert.equal(again?.data?.certification?.countsFrom, 'AS_COUNTED');
  assert.equal(again?.data?.certification?.totalChange, 0);

  // Amended later: new counts on a certified race, compared with the last unofficial count.
  const amended = counts(0).map((count) => ({ ...count, totalVotes: count.totalVotes + 1000 }));
  await recordEntry(db, { state: 'GA', type: 'CORRECTED', races: ['GA-SEN'], counts: amended, effectiveAt: '2026-12-08', sourceUrl: GA_PAGE }, await entryContext('2026-12-09T15:00:00Z'));
  assert.equal((await read(ga.id))?.data?.totalVotes, locked.totalVotes! + 1000);
}));

test('final rounds, runoffs, deadlines and the overview; wrong input writes nothing', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { source, contest } = await lockedRecord(db);
  const read = (id: string) => dbCurrentResult(db, readConfig(false), id, new Date('2026-12-20T20:00:00Z'));

  // Alaska's ranked-choice final round, beside first choices; saving it again keeps the earlier one, and undo restores it.
  const ak = await contest('AK');
  const round = (a: number, b: number) => ({ contestId: ak.id, round: 3, sourceUrl: 'https://www.elections.alaska.gov/', results: [
    { candidacyId: ak.candidacies[0].id, votes: a, isWinner: true }, { candidacyId: ak.candidacies[1].id, votes: b, isWinner: false },
  ] });
  await recordFinalRound(db, round(160_000, 150_000), await entryContext('2026-12-01T15:00:00Z'));
  const second = await recordFinalRound(db, round(160_100, 150_000), await entryContext('2026-12-01T15:05:00Z'));
  assert.equal((await read(ak.id))?.data?.finalStatus?.rankedChoiceFinalRound?.results[0].votes, 160_100);
  await undoEntry(db, { state: 'AK', entryId: second.entryId }, await entryContext('2026-12-01T15:10:00Z'));
  const rcv = await read(ak.id);
  assert.equal(rcv?.data?.finalStatus?.rankedChoiceFinalRound?.round, 3);
  assert.equal(rcv?.data?.finalStatus?.rankedChoiceFinalRound?.results[0].votes, 160_000);
  await assert.rejects(recordFinalRound(db, { ...round(1, 1), results: round(1, 1).results.map((result) => ({ ...result, isWinner: true })) }, await entryContext('2026-12-01T15:15:00Z')), /exactly one winner/);
  // A form that loaded before another editor's save is refused, and what is stored stays; one that is up to date is saved.
  const loaded = () => stateTotals(db, 'AK').then((races) => races.find((race) => race.race === 'AK-SEN')!.rankedChoice);
  const shown = await loaded();
  await assert.rejects(recordFinalRound(db, round(170_000, 150_000), await entryContext('2026-12-01T15:15:00Z'), []), /changed since this page loaded/);
  await assert.rejects(recordFinalRound(db, round(170_000, 150_000), await entryContext('2026-12-01T15:15:00Z'), shown.map((row) => ({ ...row, votes: row.votes + 1 }))), /changed since this page loaded/);
  assert.deepEqual(await loaded(), shown);
  const current = await recordFinalRound(db, round(170_000, 150_000), await entryContext('2026-12-01T15:15:00Z'), shown);
  await undoEntry(db, { state: 'AK', entryId: current.entryId }, await entryContext('2026-12-01T15:16:00Z'));
  assert.deepEqual(await loaded(), shown);
  // Two saves at the same moment: one is kept whole, and undoing it gives back what it replaced.
  const at = await entryContext('2026-12-01T15:17:00Z');
  const both = await Promise.allSettled([171_000, 172_000].map((votes) => recordFinalRound(db, round(votes, 150_000), at, shown)));
  const saved = both.filter((result) => result.status === 'fulfilled');
  assert.equal(saved.length, 1, JSON.stringify(both.map((result) => (result.status === 'rejected' ? String(result.reason) : result.status))));
  await undoEntry(db, { state: 'AK', entryId: saved[0].value.entryId }, await entryContext('2026-12-01T15:18:00Z'));
  assert.deepEqual(await loaded(), shown);
  // The marked winner needs the most votes; an exact tie needs a note on how the state decided it.
  const entries = await db.ingestionRun.count({ where: { sourceId: source.id } });
  await assert.rejects(recordFinalRound(db, round(150_000, 160_000), await entryContext('2026-12-01T15:15:00Z')), /fewer votes than another/);
  await assert.rejects(recordFinalRound(db, round(150_000, 150_000), await entryContext('2026-12-01T15:15:00Z')), /tied/);
  assert.equal(await db.ingestionRun.count({ where: { sourceId: source.id } }), entries);
  const byLot = await recordFinalRound(db, { ...round(150_000, 150_000), tieNote: 'Decided by a coin toss on Dec 1' }, await entryContext('2026-12-01T15:19:00Z'));
  assert.equal((await entryHistory(db, 'AK'))[0].notes, 'Decided by a coin toss on Dec 1');
  await undoEntry(db, { state: 'AK', entryId: byLot.entryId }, await entryContext('2026-12-01T15:20:00Z'));

  // A race that went to a runoff: the first round is certified, then the runoff's own result.
  const fl = await contest('FL');
  await db.raceCall.deleteMany({ where: { contestId: fl.id } });
  const [x, y, z] = fl.candidacies;
  await db.raceCall.createMany({ data: [x, y].map((candidacy) => ({ contestId: fl.id, candidacyId: candidacy.id, sourceId: source.id, kind: 'ADVANCED' as const, calledAt: new Date('2026-11-04T03:00:00Z'), firstSeenAt: new Date('2026-11-04T03:00:00Z') })) });
  const results = [{ candidacyId: x.id, votes: 51_000, isWinner: true }, { candidacyId: y.id, votes: 49_000, isWinner: false }];
  const firstRound = { state: 'FL', type: 'CERTIFIED' as const, races: ['FL-SEN'], effectiveAt: '2026-11-17', sourceUrl: 'https://dos.fl.gov/elections/' };
  assert.match((await previewEntry(db, firstRound)).races[0].warnings[0], /first round only/);
  await recordEntry(db, firstRound, await entryContext('2026-12-01T15:00:00Z'));
  assert.equal((await read(fl.id))?.data?.finalStatus?.label, 'First round certified Nov 17 · a runoff decides the seat');
  assert.deepEqual((await certificationOverview(db)).find((row) => row.state === 'FL')?.runoffs, ['FL-SEN']);
  const runoff = { contestId: fl.id, round: 2, sourceUrl: 'https://dos.fl.gov/elections/', results };
  await assert.rejects(recordFinalRound(db, runoff, await entryContext('2026-12-18T15:00:00Z')), /date the state certified the runoff/);
  if (z) await assert.rejects(recordFinalRound(db, { ...runoff, certifiedAt: '2026-12-17', results: [results[0], { ...results[1], candidacyId: z.id }] }, await entryContext('2026-12-18T15:00:00Z')), /Only the candidates who advanced/);
  const decided = await recordFinalRound(db, { ...runoff, certifiedAt: '2026-12-17' }, await entryContext('2026-12-18T15:00:00Z'));
  const runoffResult = await read(fl.id);
  ElectionResultsResponseSchema.parse(runoffResult);
  assert.equal(runoffResult?.data?.finalStatus?.label, 'Certified Dec 17 · decided in a runoff');
  assert.equal(runoffResult?.data?.finalStatus?.runoff?.results[0].votes, 51_000);
  assert.equal(runoffResult?.data?.finalStatus?.rankedChoiceFinalRound, undefined);
  await undoEntry(db, { state: 'FL', entryId: decided.entryId }, await entryContext('2026-12-18T16:00:00Z'));
  assert.equal((await read(fl.id))?.data?.finalStatus?.label, 'First round certified Nov 17 · a runoff decides the seat');
  const ga = await contest('GA');
  await assert.rejects(recordFinalRound(db, { contestId: ga.id, round: 2, sourceUrl: GA_PAGE, certifiedAt: '2026-12-17', results: ga.candidacies.slice(0, 2).map((candidacy, index) => ({ candidacyId: candidacy.id, votes: 1, isWinner: index === 0 })) }, await entryContext('2026-12-18T15:00:00Z')), /did not go to a runoff/);

  // Deadlines: all or none, and a state past its own with a race not certified is flagged.
  await assert.rejects(setDeadlines(db, [{ state: 'GA', deadline: '2026-12-18', sourceUrl: GA_PAGE }, { state: 'FL', deadline: '2026-11-31', sourceUrl: GA_PAGE }]), /FL: the deadline is a date/);
  assert.equal(await db.certificationDeadline.count(), 0);
  await setDeadlines(db, parseDeadlines(`GA, 2026-11-24, ${GA_PAGE}\nFL\t2026-11-17\thttps://dos.fl.gov/elections/ State canvassing board`));
  const overview = async (now: string) => Object.fromEntries((await certificationOverview(db, new Date(now))).map((row) => [row.state, row]));
  assert.equal((await overview('2026-11-24T23:00:00Z')).GA.overdue, false, 'the deadline day itself is not late');
  const late = await overview('2026-11-25T17:00:00Z');
  assert.equal(late.GA.overdue, true);
  assert.deepEqual(late.GA.uncertified.sort(), ['GA-13', 'GA-SEN']);
  assert.equal(late.AK.overdue, false, 'no deadline entered, so nothing to be past');
  assert.equal((await read(ga.id))?.data?.certificationState, 'UNOFFICIAL');
  assert.equal((await read(ga.id))?.data?.finalStatus?.certificationDeadline, '2026-11-24');

  // Wrong input is refused with the reason, and nothing is written.
  const events = await db.certificationEvent.count({ where: { sourceId: source.id } });
  const context = await entryContext('2026-12-18T15:00:00Z');
  const entry = { state: 'GA', type: 'CERTIFIED' as const, effectiveAt: '2026-11-20', sourceUrl: GA_PAGE };
  await assert.rejects(recordEntry(db, { ...entry, sourceUrl: 'sos.ga.gov' }, context), CertificationInputError);
  await assert.rejects(recordEntry(db, { ...entry, effectiveAt: '2026-12-19' }, context), /in the future/);
  await assert.rejects(recordEntry(db, { ...entry, effectiveAt: '2026-11-02' }, context), /before the election/);
  await assert.rejects(recordEntry(db, { ...entry, state: 'ZZ' }, context), /No 2026 federal races/);
  await assert.rejects(recordEntry(db, { ...entry, races: ['GA-99'] }, context), /No 2026 federal race GA-99/);
  await assert.rejects(recordEntry(db, { ...entry, type: 'RECOUNT_STARTED' }, context), /Choose the race/);
  await assert.rejects(recordEntry(db, { ...entry, type: 'CORRECTED', races: ['GA-SEN'] }, context), /amended counts/);
  const [leader] = (await stateTotals(db, 'GA')).find((race) => race.race === 'GA-SEN')!.candidates;
  // One candidate left out is an error, never 0 votes.
  await assert.rejects(recordEntry(db, { ...entry, counts: [{ race: 'GA-SEN', totalVotes: leader.votes, votes: [{ candidacyId: leader.candidacyId, votes: leader.votes }] }] }, context), /no certified count for/);
  assert.equal(await db.certificationEvent.count({ where: { sourceId: source.id } }), events);
}));

test('a count that collapses is held, and so is a second winner', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { source, finals, feed, contest } = await lockedRecord(db);
  const ga = await contest('GA');
  // As on a feed that answers "not modified": what is held must still be read again.
  feed.options.useEtags = true;
  const georgia = feed.docs[87087] as { candidates: Array<{ name: string; votes: number; winner: boolean }> };
  const counts = georgia.candidates.map((candidate) => candidate.votes);
  const setCounts = (share: number) => georgia.candidates.forEach((candidate, index) => { candidate.votes = Math.round(counts[index] * share); });
  const current = async () => (await contest('GA')).currentSnapshotId;
  const pass = () => finals.finalsPass({ states: ['GA'] });
  const standing = async () => (await db.raceCall.findMany({ where: { contestId: ga.id, kind: 'WINNER', retractedAt: null }, select: { candidacy: { select: { ballotName: true } } } })).map((call) => call.candidacy.ballotName);
  const before = await current();
  const [winner, other] = [...georgia.candidates].sort((a, b) => Number(b.winner) - Number(a.winner));
  assert.deepEqual(await standing(), [winner.name]);

  // No votes at all: held for as long as it lasts, and the calls in that document are not read either.
  setCounts(0);
  winner.winner = false;
  for (let index = 0; index < 4; index++) assert.deepEqual([(await pass()).published, await current()], [0, before]);
  assert.deepEqual(await standing(), [winner.name]);
  assert(await db.ingestionError.findFirst({ where: { ingestionRun: { sourceId: source.id }, code: 'RACE_REJECTED', message: { contains: 'votes to none' } } }));
  winner.winner = true;

  // A tenth of the votes: held twice, then the third document in a row confirms it. One good document in between starts over.
  setCounts(0.1);
  assert.equal((await pass()).published, 0);
  setCounts(1);
  await pass();
  setCounts(0.1);
  assert.deepEqual([(await pass()).published, (await pass()).published], [0, 0]);
  assert.equal(await current(), before);
  assert.equal((await pass()).published, 1);
  // Ordinary corrections, up or down, publish at once.
  setCounts(0.09);
  assert.equal((await pass()).published, 1);
  setCounts(0.99);
  assert.equal((await pass()).published, 1);

  // Two winners in one document: the first call stands and the second is never added.
  other.winner = true;
  for (let index = 0; index < 3; index++) await pass();
  assert.deepEqual(await standing(), [winner.name]);
  // The feed moves the call: the new one is added when the old one is retracted, so the two never stand together.
  winner.winner = false;
  await pass();
  assert.deepEqual(await standing(), [winner.name]);
  await pass();
  assert.deepEqual(await standing(), [other.name]);
}));

test('a race the database refused to save is published by the next pass, on a feed that says nothing changed', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { feed, contest } = await lockedRecord(db);
  feed.options.useEtags = true;
  let refusals = 1;
  const busy = new Proxy(db, {
    get(target, name) {
      if (name === '$transaction' && refusals > 0) {
        return async () => { refusals -= 1; throw new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict or a deadlock', { code: 'P2034', clientVersion: 'test' }); };
      }
      const value = Reflect.get(target, name);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const pass = await ingestor(busy, feed.fetchImpl, {});
  const before = (await contest('GA')).currentSnapshotId;
  (feed.docs[87087] as { candidates: Array<{ votes: number }> }).candidates[0].votes += 10;
  assert.equal((await pass.finalsPass({ states: ['GA'] })).published, 0);
  assert.deepEqual([refusals, (await contest('GA')).currentSnapshotId], [0, before]);
  assert.equal((await pass.finalsPass({ states: ['GA'] })).published, 1);
}));

test('a document that could not be stored is stored later; a certification entry is then kept in the database', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { source, feed } = await lockedRecord(db);
  let down = true;
  const artifactStore = { describe: 'test store', put: async (name: string) => { if (down) throw new Error('store is down'); return `test:${name}`; } };
  const pass = await ingestor(db, feed.fetchImpl, { artifactStore });
  const georgia = feed.docs[87087] as { candidates: Array<{ votes: number }> };
  georgia.candidates[0].votes += 10;
  assert.equal((await pass.finalsPass({ states: ['GA'] })).published, 1);
  const unstored = () => db.rawArtifact.findMany({ where: { sourceId: source.id, storageKey: { startsWith: 'unstored:' } }, select: { id: true, metadata: true } });
  const [document, ...others] = await unstored();
  assert.equal(others.length, 0);

  await recordEntry(db, { state: 'GA', type: 'CERTIFIED', races: ['GA-SEN'], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE }, { ...await entryContext('2026-12-01T15:00:00Z'), store: { artifactStore, artifactDir: '' } });
  const kept = (await unstored()).find((row) => row.id !== document.id)!.metadata as { document: string };
  assert.equal(JSON.parse(kept.document).race, 'GA-SEN');

  // The store is back: the next pass uploads it, whatever that pass reads.
  down = false;
  await pass.finalsPass({ states: ['GA'] });
  const stored = await db.rawArtifact.findUniqueOrThrow({ where: { id: document.id } });
  assert(stored.storageKey.startsWith('test:'));
  assert.equal((stored.metadata as { stored: boolean; kind: string }).stored, true);
  assert.equal((stored.metadata as { kind: string }).kind, 'detail');
}));

test('calls on a certified race stay as they are; what the feed changed is a warning, and an uncertified race still follows it', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { source, finals, feed, contest } = await lockedRecord(db);
  const ga = await contest('GA');
  const calls = () => db.raceCall.findMany({ where: { contestId: ga.id }, orderBy: { id: 'asc' }, select: { id: true, candidacyId: true, kind: true, retractedAt: true } });
  const entry = await recordEntry(db, { state: 'GA', type: 'CERTIFIED', races: ['GA-SEN'], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE }, await entryContext('2026-12-01T15:00:00Z'));
  const before = await calls();
  assert.equal(before.length, 1);

  // The feed drops the winner and names another, in two documents in a row.
  const [winner, other] = (feed.docs[87087] as { candidates: Array<{ name: string; winner: boolean }> }).candidates.sort((a, b) => Number(b.winner) - Number(a.winner));
  winner.winner = false;
  other.winner = true;
  for (let pass = 0; pass < 3; pass++) assert.equal((await finals.finalsPass({ states: ['GA'] })).calls.length, 0);
  assert.deepEqual(await calls(), before);
  const warnings = await db.ingestionError.findMany({ where: { ingestionRun: { sourceId: source.id }, message: { contains: 'GA-SEN: certified; civicAPI now calls' } } });
  assert.equal(warnings.length, 1);
  assert(warnings[0].message.includes(`now calls ${other.name} (winner) and no longer calls ${winner.name} (winner)`), warnings[0].message);

  // Reopened, the race follows the feed again.
  await undoEntry(db, { state: 'GA', entryId: entry.entryId }, await entryContext('2026-12-02T15:00:00Z'));
  for (let pass = 0; pass < 2; pass++) await finals.finalsPass({ states: ['GA'] });
  assert.notDeepEqual(await calls(), before);
}));

/** Runs the ballot sync for Georgia's Senate race; `georgia` changes what civicAPI lists for it. Every other race has no `elections` row, so it is skipped. */
type FeedRace = { candidates: Array<{ name: string; votes: number; winner: boolean; advanced?: boolean }> };
const standingCalls = async (db: PrismaClient, contestId: string) =>
  (await db.raceCall.findMany({ where: { contestId, retractedAt: null }, orderBy: { firstSeenAt: 'asc' }, select: { kind: true, candidacy: { select: { ballotName: true } } } })).map((call) => `${call.kind} ${call.candidacy.ballotName}`);

test('a race certified before its call takes the winner its certified count elects, and nobody else', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { finals, feed, contest } = await lockedRecord(db);
  const ga = await contest('GA');
  const [leader, other] = (feed.docs[87087] as FeedRace).candidates.sort((a, b) => b.votes - a.votes);
  await db.raceCall.deleteMany({ where: { contestId: ga.id } });
  leader.winner = false;
  await recordEntry(db, { state: 'GA', type: 'CERTIFIED', races: ['GA-SEN'], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE }, await entryContext('2026-12-01T15:00:00Z'));
  const certified = (await contest('GA')).currentSnapshotId;
  const pass = async () => {
    for (let index = 0; index < 2; index++) await finals.finalsPass({ states: ['GA'] });
    assert.equal((await contest('GA')).currentSnapshotId, certified);
    return standingCalls(db, ga.id);
  };
  assert.deepEqual(await pass(), []);

  // The candidate who trails in the certified count, whatever the feed's own count now says.
  const votes = other.votes;
  Object.assign(other, { winner: true, votes: leader.votes + 1 });
  assert.deepEqual(await pass(), []);
  other.votes = votes;
  // Two winners at once, one of them not on the ballot we hold, and a runoff.
  leader.winner = true;
  assert.deepEqual(await pass(), []);
  other.winner = false;
  const stranger = { ...structuredClone(other), candidate_id: 999_999, name: 'Someone Else', votes: 1, winner: true };
  (feed.docs[87087] as FeedRace).candidates.push(stranger);
  assert.deepEqual(await pass(), []);
  (feed.docs[87087] as FeedRace).candidates.pop();
  other.advanced = true;
  assert.deepEqual(await pass(), []);
  other.advanced = false;

  assert.deepEqual(await pass(), [`WINNER ${leader.name}`]);
  // Once called, the race keeps its winner when the feed drops the flag.
  leader.winner = false;
  assert.deepEqual(await pass(), [`WINNER ${leader.name}`]);
}));

test('a certified race left with the wrong winner takes the one its certified count elects', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { feed, contest } = await lockedRecord(db);
  const ga = await contest('GA');
  // Each refresh from the admin screen is a new ingestor, which remembers nothing of the last one.
  const refresh = async () => (await ingestor(db, feed.fetchImpl, { tierA: noTierA })).finalsPass({ states: ['GA'] });
  const [first, second] = (feed.docs[87087] as FeedRace).candidates.sort((a, b) => b.votes - a.votes);
  [first.votes, second.votes] = [second.votes, first.votes];
  Object.assign(first, { winner: false });
  Object.assign(second, { winner: true });
  for (let index = 0; index < 3; index++) assert.deepEqual((await refresh()).callsHeld, [`GA-SEN: winner call for ${second.name} held back; another candidate is also marked as the winner`]);
  assert.deepEqual(await standingCalls(db, ga.id), [`WINNER ${first.name}`]);

  await recordEntry(db, { state: 'GA', type: 'CERTIFIED', races: ['GA-SEN'], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE }, await entryContext('2026-12-01T15:00:00Z'));
  const certified = (await contest('GA')).currentSnapshotId;
  const moved = await refresh();
  assert.deepEqual([moved.calls, moved.callsHeld], [[`GA-SEN called for ${second.name}`, 'GA-SEN winner call retracted'], []]);
  assert.deepEqual(await standingCalls(db, ga.id), [`WINNER ${second.name}`]);
  // Kept as history, not deleted.
  assert.equal(await db.raceCall.count({ where: { contestId: ga.id, retractedAt: { not: null } } }), 1);

  // The feed goes back to the candidate who lost the certified count: refused, however often.
  Object.assign(first, { winner: true });
  Object.assign(second, { winner: false });
  for (let index = 0; index < 3; index++) {
    const refused = await refresh();
    assert.deepEqual([refused.calls, refused.callsHeld.length], [[], 1]);
    assert(refused.callsHeld[0].startsWith(`GA-SEN: certified; civicAPI now calls ${first.name}`), refused.callsHeld[0]);
  }
  assert.deepEqual(await standingCalls(db, ga.id), [`WINNER ${second.name}`]);
  assert.equal((await contest('GA')).currentSnapshotId, certified);
}));

test('the preview says when an opposed race has no winner call, or one for a candidate who does not lead the count', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { source, contest } = await lockedRecord(db);
  const warnings = async (state: string, input: Partial<Parameters<typeof previewEntry>[1]> = {}) =>
    (await previewEntry(db, { state, type: 'CERTIFIED', races: [`${state}-SEN`], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE, ...input })).races[0].warnings;
  const [ga, me, fl] = [await contest('GA'), await contest('ME'), await contest('FL')];
  const votes = ga.candidacies.map((candidacy) => ({ candidacyId: candidacy.id, name: candidacy.ballotName, votes: Number(ga.currentSnapshot!.candidateVotes.filter((vote) => vote.candidacyId === candidacy.id).sort((a, b) => Number(b.votes - a.votes))[0].votes) })).sort((a, b) => b.votes - a.votes);
  const [leader, other] = votes;
  const totalVotes = leader.votes + other.votes;
  const counts = (first: number, second: number) => [{ race: 'GA-SEN', totalVotes, votes: [{ candidacyId: leader.candidacyId, votes: first }, { candidacyId: other.candidacyId, votes: second }] }];
  assert.deepEqual(await warnings('GA'), [], 'the winner leads');

  // The state's own count puts the other candidate ahead, or level; a correction is checked the same way.
  const behind = new RegExp(`^The site shows ${leader.name} as the winner, but this count does not put them ahead`);
  const flipped = counts(other.votes, leader.votes);
  assert.equal((await warnings('GA', { counts: flipped })).length, 1);
  assert.match((await warnings('GA', { counts: flipped }))[0], behind);
  assert.match((await warnings('GA', { counts: counts(other.votes, other.votes) }))[0], behind);
  const entry = await recordEntry(db, { state: 'GA', type: 'CERTIFIED', races: ['GA-SEN'], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE }, await entryContext('2026-12-01T15:00:00Z'));
  assert.match((await warnings('GA', { type: 'CORRECTED', effectiveAt: '2026-11-25', counts: flipped }))[0], behind);
  await undoEntry(db, { state: 'GA', entryId: entry.entryId }, await entryContext('2026-12-01T16:00:00Z'));

  await db.raceCall.deleteMany({ where: { contestId: { in: [ga.id, me.id, fl.id] } } });
  const uncalled = await warnings('GA');
  assert.equal(uncalled.length, 1);
  assert.match(uncalled[0], /^No winner has been called/);
  assert.deepEqual(await warnings('GA', { type: 'RECOUNT_STARTED' }), []);
  // One candidate on the ballot needs no call.
  await db.candidacy.update({ where: { id: other.candidacyId }, data: { ballotStatus: 'WRITE_IN' } });
  assert.deepEqual(await warnings('GA'), []);

  // Ranked choice and runoffs keep their own warning; a ranked-choice winner may trail on first choices.
  assert.deepEqual((await warnings('ME')).map((line) => line.slice(0, 28)), ['Not decided on first choices']);
  const trailing = me.currentSnapshot!.candidateVotes.sort((a, b) => Number(a.votes - b.votes))[0].candidacyId;
  const call = { sourceId: source.id, calledAt: new Date('2026-11-04T03:00:00Z'), firstSeenAt: new Date('2026-11-04T03:00:00Z') };
  await db.raceCall.create({ data: { ...call, contestId: me.id, candidacyId: trailing, kind: 'WINNER' } });
  assert.deepEqual(await warnings('ME'), []);
  await db.raceCall.createMany({ data: fl.candidacies.slice(0, 2).map((candidacy) => ({ ...call, contestId: fl.id, candidacyId: candidacy.id, kind: 'ADVANCED' as const })) });
  assert.deepEqual((await warnings('FL')).map((line) => line.slice(0, 16)), ['Went to a runoff']);
}));

test('the most certified votes bring no winner in a ranked-choice race, a runoff, or a state that asks for a majority', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { source, finals, feed, contest } = await lockedRecord(db);
  const leaderOf = async (state: string) => {
    const row = await contest(state);
    const candidates = (feed.docs[row.sourceContestId!] as FeedRace).candidates.sort((a, b) => b.votes - a.votes);
    await db.raceCall.deleteMany({ where: { contestId: row.id } });
    return { row, candidates, id: (name: string) => row.candidacies.find((candidacy) => candidacy.ballotName === name)!.id };
  };
  const [me, fl, ga] = [await leaderOf('ME'), await leaderOf('FL'), await leaderOf('GA')];
  await db.raceCall.createMany({ data: fl.candidates.slice(0, 2).map(({ name }) => ({ contestId: fl.row.id, candidacyId: fl.id(name), sourceId: source.id, kind: 'ADVANCED' as const, calledAt: new Date('2026-11-04T03:00:00Z'), firstSeenAt: new Date('2026-11-04T03:00:00Z') })) });
  const before = await standingCalls(db, fl.row.id);
  const certify = async (state: string, counts?: Parameters<typeof recordEntry>[1]['counts']) =>
    recordEntry(db, { state, type: 'CERTIFIED', races: [`${state}-SEN`], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE, counts }, await entryContext('2026-12-01T15:00:00Z'));
  await certify('ME');
  await certify('FL');
  await certify('GA', [{ race: 'GA-SEN', totalVotes: ga.candidates[0].votes * 2, votes: ga.candidates.map(({ name, votes }) => ({ candidacyId: ga.id(name), votes })) }]);

  for (const { candidates } of [me, fl, ga]) candidates.forEach((candidate, index) => Object.assign(candidate, { winner: index === 0, advanced: false }));
  for (let index = 0; index < 3; index++) await finals.finalsPass({ states: ['ME', 'FL', 'GA'] });
  assert.deepEqual([await standingCalls(db, me.row.id), await standingCalls(db, fl.row.id), await standingCalls(db, ga.row.id)], [[], before, []]);
}));

async function ballotSync(db: PrismaClient, georgia: (region: { candidates: Array<Record<string, unknown>> | null; election_id: unknown }) => void, others: Record<string, unknown> = {}) {
  const regions = (office: 'HOUSE' | 'SENATE') => Object.fromEntries(ballotRaces(2026)!.filter((race) => race.officeType === office).map((race) => [
    office === 'SENATE' ? race.state.toLowerCase() : `${race.state.toLowerCase()}-${race.district === '00' ? 'al' : race.district}`,
    { name: 'x', candidates: [{ name: 'A Candidate', party: 'Democratic' }] },
  ]));
  const senate: Record<string, unknown> = { ...regions('SENATE'), ga: structuredClone(fixture('senate-aggregate.json').region_results.ga), ...others };
  georgia(senate.ga as Parameters<typeof georgia>[0]);
  return syncBallot({ apply: true, db, fecLookup: null, getJson: async (url) => ({ region_results: url.endsWith('/87524') ? regions('HOUSE') : senate }) });
}

async function withGeorgiaElection(db: PrismaClient, contestId: string, run: () => Promise<void>) {
  const election = await db.election.create({ data: { state: 'GA', district: null, officeType: 'SENATE', electionDate: new Date('2026-11-03'), electionType: 'GENERAL', cycle: 2026 } });
  try {
    await db.contest.update({ where: { id: contestId }, data: { legacyElectionId: election.id } });
    await run();
  } finally {
    await db.election.delete({ where: { id: election.id } });
  }
}
const ballotRows = (db: PrismaClient, contestId: string) => db.candidacy.findMany({
  where: { contestId }, orderBy: { id: 'asc' }, select: { id: true, ballotName: true, ballotStatus: true, ballotOrder: true, partyId: true, sourceCandidateId: true, person: { select: { displayName: true } } },
});

test('the ballot sync leaves a certified race as it is and says what civicAPI changed; an uncertified one still follows', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { contest } = await lockedRecord(db);
  const ga = await contest('GA');
  await withGeorgiaElection(db, ga.id, async () => {
    await ballotSync(db, () => {});
    const before = await ballotRows(db, ga.id);
    const entry = await recordEntry(db, { state: 'GA', type: 'CERTIFIED', races: ['GA-SEN'], effectiveAt: '2026-11-20', sourceUrl: GA_PAGE }, await entryContext('2026-12-01T15:00:00Z'));

    const swapped = (region: { candidates: Array<Record<string, unknown>> | null }) => {
      const [first, second] = region.candidates!;
      [first.name, second.name] = [second.name, first.name];
      region.candidates!.push({ candidate_id: 999002, name: 'Late Addition', party: 'Green' });
    };
    const certified = await ballotSync(db, swapped);
    assert.deepEqual(await ballotRows(db, ga.id), before);
    assert.equal(certified.certifiedDiffers.length, 1);
    assert.match(certified.certifiedDiffers[0], /^GA-SEN: civicAPI lists .* as .*adds Late Addition \(Green\)$/);
    assert.deepEqual((await ballotSync(db, () => {})).certifiedDiffers, []);

    await undoEntry(db, { state: 'GA', entryId: entry.entryId }, await entryContext('2026-12-02T15:00:00Z'));
    assert.deepEqual((await ballotSync(db, swapped)).certifiedDiffers, []);
    assert((await ballotRows(db, ga.id)).some((row) => row.ballotName === 'Late Addition'));
  });
}));

test('a race whose candidate list is missing or cut short keeps its candidates', { skip: !testDatabaseUrl }, () => withDatabase(async (db) => {
  const { contest } = await lockedRecord(db);
  const [ga, fl] = [await contest('GA'), await contest('FL')];
  await withGeorgiaElection(db, ga.id, async () => {
    await ballotSync(db, () => {});
    const before = await ballotRows(db, ga.id);
    assert(before.length >= 2);
    // Every list gone: the whole run is refused.
    await assert.rejects(ballotSync(db, (region) => { region.candidates = null; }), /not writing/);
    await assert.rejects(ballotSync(db, (region) => { region.candidates = region.candidates!.slice(0, 1); }), /not writing/);
    assert.deepEqual(await ballotRows(db, ga.id), before);
    // One list gone among many: that race is left alone. Forty candidates in Florida stand in for the other races.
    const florida = await db.election.create({ data: { state: 'FL', district: null, officeType: 'SENATE', electionDate: new Date('2026-11-03'), electionType: 'GENERAL', cycle: 2026 } });
    try {
      await db.contest.update({ where: { id: fl.id }, data: { legacyElectionId: florida.id } });
      const many = { fl: { election_id: fl.sourceContestId, name: 'Florida', candidates: Array.from({ length: 40 }, (_, index) => ({ candidate_id: 880000 + index, name: `Filler ${index}`, party: 'Independent' })) } };
      await ballotSync(db, () => {}, many);
      const report = await ballotSync(db, (region) => { region.candidates = null; }, many);
      assert.deepEqual(report.racesWithoutCandidates, ['GA-SEN']);
      assert.deepEqual(await ballotRows(db, ga.id), before);
    } finally {
      await db.election.delete({ where: { id: florida.id } });
    }
  });
}));

test('pasted counts: races in front or chosen, votes with commas, totals, shares, and every unusable line reported', () => {
  const candidates = (names: string[]) => names.map((name) => ({ candidacyId: name, name, party: null, votes: 0 }));
  const races = [{ race: 'AK-SEN', candidates: candidates(['Mary Peltola', 'Dan Sullivan', 'Daniel J. Jr. Sullivan']) }, { race: 'AK-00', candidates: candidates(['Nick Begich III', 'Bill Hill']) }];
  const parsed = parseCounts('AK-SEN\tMary Peltola (Democratic)\t144,583\t50.3%\nAK-SEN, Dan Sullivan, "132,022"\nAK-SEN Total votes 287479\nak-al, Begich, 136402\n\nAK-SEN, Write-in, 12\nAK-07, Bill Hill, 3\nBill Hill 119899', races);
  assert.deepEqual(parsed.counts, [
    { race: 'AK-SEN', totalVotes: 287_479, votes: [{ candidacyId: 'Mary Peltola', votes: 144_583 }, { candidacyId: 'Dan Sullivan', votes: 132_022 }] },
    { race: 'AK-00', totalVotes: null, votes: [{ candidacyId: 'Nick Begich III', votes: 136_402 }] },
  ]);
  assert.equal(parsed.problems.length, 3);
  assert.match(parsed.problems[0], /Write-in does not match/);
  assert.match(parsed.problems[1], /no race AK-07/);
  assert.match(parsed.problems[2], /which race/);
  assert.deepEqual(parseCounts('Bill Hill 119,899', races, 'AK-00').counts[0].votes, [{ candidacyId: 'Bill Hill', votes: 119_899 }]);
  assert.throws(() => parseDeadlines('WV, Dec 1, https://example.gov/'), /Line 1/);
});
