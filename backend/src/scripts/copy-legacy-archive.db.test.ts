/**
 * Tests for copy-legacy-archive.ts against two throwaway databases, both migrated:
 *   LEGACY_COPY_TEST_SOURCE_URL=postgresql://.../legacy_test LEGACY_COPY_TEST_TARGET_URL=postgresql://.../mycroft_test \
 *     npm run test:legacy-copy
 * Both databases are wiped. Their names must end in `_test`.
 *
 * Without those two settings, and with TEST_DATABASE_URL set (as in CI), the test creates its own
 * pair on TEST_DATABASE_URL's server (`<database>_legacy_src_test` and `<database>_legacy_dst_test`),
 * applies the migrations to both, and drops them afterwards. CI fails on a skipped test.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { APPLY_ORDER, checkUrls, runCopy } from './copy-legacy-archive.js';

/** `postgresql://host/ci_main` → `postgresql://host/ci_main<suffix>`, keeping credentials and options. */
function sibling(url: string, suffix: string): string {
  const next = new URL(url);
  next.pathname = `${next.pathname.replace(/^\//, '')}${suffix}`;
  return next.toString();
}

const given = Boolean(process.env.LEGACY_COPY_TEST_SOURCE_URL && process.env.LEGACY_COPY_TEST_TARGET_URL);
const serverUrl = given ? undefined : process.env.TEST_DATABASE_URL;
const sourceUrl = given ? process.env.LEGACY_COPY_TEST_SOURCE_URL : serverUrl && sibling(serverUrl, '_legacy_src_test');
const targetUrl = given ? process.env.LEGACY_COPY_TEST_TARGET_URL : serverUrl && sibling(serverUrl, '_legacy_dst_test');
const skip = !sourceUrl || !targetUrl;
const server = serverUrl ? new PrismaClient({ datasources: { db: { url: serverUrl } } }) : undefined;
const dbName = (url: string) => new URL(url).pathname.replace(/^\//, '');

/** Creates the two databases on TEST_DATABASE_URL's server and applies every migration to each. */
async function createOwnDatabases() {
  for (const url of [sourceUrl!, targetUrl!]) {
    const name = dbName(url);
    assert.match(name, /^[A-Za-z0-9_]+_test$/, `refusing to create ${name}`);
    await server!.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await server!.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
  }
}
const isTestDb = (url: string) => new URL(url).pathname.endsWith('_test');

const legacy = new PrismaClient({ datasources: { db: { url: sourceUrl ?? 'postgresql://unused' } } });
const mycroft = new PrismaClient({ datasources: { db: { url: targetUrl ?? 'postgresql://unused' } } });
const quiet = () => {};

const CHECKED = [...APPLY_ORDER, 'data_sources', 'contests', 'candidacies', 'reporting_units'];

async function wipe(db: PrismaClient) {
  await db.$executeRawUnsafe(
    `TRUNCATE data_sources, election_events, people, ingestion_runs, raw_artifacts, result_snapshots, candidate_votes,
       contest_metrics, market_snapshots, contests, candidacies, reporting_units CASCADE`,
  );
}

/** md5 of every row of each table, keyed by id, to show which rows changed. */
async function fingerprint(db: PrismaClient): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const table of CHECKED) {
    const rows = await db.$queryRawUnsafe<{ id: string; hash: string }[]>(`SELECT id, md5(t::text) AS hash FROM "${table}" t`);
    for (const row of rows) out.set(`${table}/${row.id}`, row.hash);
  }
  return out;
}

const hour = (h: number) => new Date(Date.UTC(2026, 10, 15, h));

async function seedShared(db: PrismaClient) {
  await db.dataSource.createMany({
    data: [
      { id: 'src-civic', key: 'civicapi', name: 'civicAPI', type: 'LICENSED_PROVIDER', attributionText: 'civicAPI' },
      { id: 'src-kalshi', key: 'kalshi', name: 'Kalshi', type: 'OTHER', attributionText: 'Kalshi' },
    ],
  });
  await db.electionEvent.create({ data: { id: 'ev-1', name: 'General', electionDate: new Date('2026-11-03'), type: 'GENERAL', cycle: 2026 } });
  await db.contest.createMany({
    data: [
      { id: 'contest-1', electionEventId: 'ev-1', name: 'ZZ Senate', office: 'Senate', stateCode: 'ZZ' },
      { id: 'contest-2', electionEventId: 'ev-1', name: 'ZZ House 1', office: 'House', stateCode: 'ZZ' },
    ],
  });
  await db.person.createMany({
    data: [
      { id: 'person-1', displayName: 'Ann A', normalizedName: 'ann a' },
      { id: 'person-2', displayName: 'Bob B', normalizedName: 'bob b' },
    ],
  });
  await db.candidacy.createMany({
    data: [
      { id: 'cand-1', personId: 'person-1', contestId: 'contest-1' },
      { id: 'cand-2', personId: 'person-2', contestId: 'contest-1' },
    ],
  });
  await db.reportingUnit.createMany({
    data: [
      { id: 'ru-state', sourceId: 'src-civic', sourceUnitId: 'ZZ', name: 'ZZ', type: 'STATE' },
      { id: 'ru-county', sourceId: 'src-civic', sourceUnitId: 'ZZ-001', name: 'County 1', type: 'COUNTY' },
    ],
  });
  await db.ingestionRun.create({ data: { id: 'run-0', sourceId: 'src-civic', parserVersion: '1', status: 'SUCCEEDED' } });
  await db.rawArtifact.create({ data: { id: 'raw-0', sourceId: 'src-civic', ingestionRunId: 'run-0', storageKey: 'raw/0', contentSha256: 'sha-0' } });
  await db.resultSnapshot.create({
    data: { id: 'snap-0', contestId: 'contest-1', sourceId: 'src-civic', ingestionRunId: 'run-0', rawArtifactId: 'raw-0', payloadSha256: 'p-0', publicationStatus: 'PUBLISHED' },
  });
  await db.candidateVote.createMany({
    data: [
      { id: 'vote-0a', snapshotId: 'snap-0', candidacyId: 'cand-1', reportingUnitId: 'ru-state', votes: 1000n },
      { id: 'vote-0b', snapshotId: 'snap-0', candidacyId: 'cand-2', reportingUnitId: 'ru-state', votes: 900n },
    ],
  });
  await db.contestMetric.create({ data: { id: 'metric-0', snapshotId: 'snap-0', reportingUnitId: 'ru-state', votesCounted: 1900n } });
  for (const h of [0, 1, 2]) await db.marketSnapshot.create({ data: market(`ms-${h}`, h) });
}

function market(id: string, h: number, contestId: string | null = 'contest-1') {
  return {
    id,
    sourceId: 'src-kalshi',
    provider: 'KALSHI' as const,
    scope: 'STATE_SENATE' as const,
    sourceEventId: 'SENATEZZ-26',
    sourceMarketId: 'SENATEZZ-26-D',
    outcome: 'Democratic',
    contestId,
    stateCode: 'ZZ',
    priceType: 'MIDPOINT' as const,
    price: '0.5123',
    volume: '123456789012345.67',
    capturedHour: hour(h),
    fetchedAt: hour(h),
  };
}

async function seedLegacyOnly(db: PrismaClient) {
  // A contest and a candidacy only legacy has: rows pointing at them are skipped, not copied.
  await db.contest.create({ data: { id: 'contest-legacy', electionEventId: 'ev-1', name: 'ZZ House 2', office: 'House', stateCode: 'ZZ' } });
  await db.candidacy.create({ data: { id: 'cand-legacy', personId: 'person-1', contestId: 'contest-2' } });

  // The Nov 14-17 gap: a run, its document, the snapshot built from it, and its votes and metrics.
  await db.ingestionRun.create({ data: { id: 'run-1', sourceId: 'src-civic', parserVersion: '1', status: 'SUCCEEDED', metadata: { note: 'gap' } } });
  await db.rawArtifact.create({
    data: { id: 'raw-1', sourceId: 'src-civic', ingestionRunId: 'run-1', storageKey: 'raw/1', contentSha256: 'sha-1', payloadByteSize: 9007199254740993n, metadata: { page: 1, nested: { ok: true } } },
  });
  await db.resultSnapshot.create({
    data: { id: 'snap-1', contestId: 'contest-1', sourceId: 'src-civic', ingestionRunId: 'run-1', rawArtifactId: 'raw-1', payloadSha256: 'p-1', publicationStatus: 'PUBLISHED', reportingStatus: 'PARTIAL', notes: 'between' },
  });
  await db.candidateVote.createMany({
    data: [
      { id: 'vote-1a', snapshotId: 'snap-1', candidacyId: 'cand-1', reportingUnitId: 'ru-state', votes: 500n, sourceVotePercentage: '52.6316' },
      { id: 'vote-1b', snapshotId: 'snap-1', candidacyId: 'cand-2', reportingUnitId: 'ru-state', votes: 450n },
      { id: 'vote-1c', snapshotId: 'snap-1', candidacyId: 'cand-legacy', reportingUnitId: 'ru-state', votes: 1n },
    ],
  });
  await db.contestMetric.create({ data: { id: 'metric-1', snapshotId: 'snap-1', reportingUnitId: 'ru-state', votesCounted: 950n, reportingPercentage: '48.1234' } });

  // The same snapshot both databases ingested on their own, under different ids. Mycroft has one of its votes.
  await db.resultSnapshot.create({ data: { id: 'snap-2-legacy', contestId: 'contest-2', sourceId: 'src-civic', payloadSha256: 'p-2' } });
  await db.candidateVote.createMany({
    data: [
      { id: 'vote-2a-legacy', snapshotId: 'snap-2-legacy', candidacyId: 'cand-1', reportingUnitId: 'ru-county', votes: 10n },
      { id: 'vote-2b-legacy', snapshotId: 'snap-2-legacy', candidacyId: 'cand-2', reportingUnitId: 'ru-county', votes: 20n },
    ],
  });

  // A document both have under different ids, and a snapshot only legacy built from it.
  await db.rawArtifact.create({ data: { id: 'raw-2-legacy', sourceId: 'src-civic', ingestionRunId: 'run-0', storageKey: 'raw/2', contentSha256: 'sha-2' } });
  await db.resultSnapshot.create({ data: { id: 'snap-3', contestId: 'contest-2', sourceId: 'src-civic', ingestionRunId: 'run-0', rawArtifactId: 'raw-2-legacy', payloadSha256: 'p-3' } });

  // Hourly prices: two missing hours, one hour Mycroft has under another id, and one on a legacy-only contest.
  await db.marketSnapshot.create({ data: market('ms-3', 3) });
  await db.marketSnapshot.create({ data: market('ms-4', 4, null) });
  await db.marketSnapshot.create({ data: market('ms-7-legacy', 7) });
  await db.marketSnapshot.create({ data: { ...market('ms-5', 5, 'contest-legacy'), sourceMarketId: 'HOUSEZZ2-26-D' } });
}

async function seedMycroftOnly(db: PrismaClient) {
  await db.resultSnapshot.create({ data: { id: 'snap-2-mycroft', contestId: 'contest-2', sourceId: 'src-civic', payloadSha256: 'p-2' } });
  await db.candidateVote.create({ data: { id: 'vote-2a-mycroft', snapshotId: 'snap-2-mycroft', candidacyId: 'cand-1', reportingUnitId: 'ru-county', votes: 10n } });
  await db.ingestionRun.create({ data: { id: 'run-9', sourceId: 'src-civic', parserVersion: '1' } });
  await db.rawArtifact.create({ data: { id: 'raw-2-mycroft', sourceId: 'src-civic', ingestionRunId: 'run-9', storageKey: 'raw/2', contentSha256: 'sha-2' } });
  await db.marketSnapshot.create({ data: market('ms-6', 6) });
  await db.marketSnapshot.create({ data: { ...market('ms-7-mycroft', 7), price: '0.6000' } });
}

before(async () => {
  if (skip) return;
  if (server) await createOwnDatabases();
  assert(isTestDb(sourceUrl!) && isTestDb(targetUrl!), 'Both test database names must end in _test');
  for (const db of [legacy, mycroft]) {
    await wipe(db);
    await seedShared(db);
  }
  await seedLegacyOnly(legacy);
  await seedMycroftOnly(mycroft);
});

after(async () => {
  await Promise.all([legacy.$disconnect(), mycroft.$disconnect()]);
  if (!server || skip) return;
  for (const url of [sourceUrl!, targetUrl!]) await server.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName(url)}" WITH (FORCE)`);
  await server.$disconnect();
});

test('checkUrls refuses a missing or repeated URL', () => {
  assert.throws(() => checkUrls({ DATABASE_URL: 'postgresql://a/x' }), /LEGACY_ARCHIVE_DATABASE_URL is not set/);
  assert.throws(() => checkUrls({ LEGACY_ARCHIVE_DATABASE_URL: 'postgresql://a/x' }), /DATABASE_URL is not set/);
  assert.throws(() => checkUrls({ LEGACY_ARCHIVE_DATABASE_URL: 'postgresql://a/x', DATABASE_URL: 'postgresql://a/x' }), /are the same/);
  assert.deepEqual(checkUrls({ LEGACY_ARCHIVE_DATABASE_URL: 'postgresql://a/x', DATABASE_URL: 'postgresql://b/x' }), {
    sourceUrl: 'postgresql://a/x',
    targetUrl: 'postgresql://b/x',
  });
});

test('checkUrls asks for encryption on a public address, and never repeats the password', () => {
  const at = (host: string, options = '') => `postgresql://owner:hunter2@${host}/x${options}`;
  const check = (target: string) => checkUrls({ LEGACY_ARCHIVE_DATABASE_URL: at('localhost'), DATABASE_URL: target });
  for (const target of [at('db.example.com:5432'), at('db.example.com', '?sslmode=prefer'), at('203.0.113.5'), at('[2001:db8::1]')]) {
    assert.throws(() => check(target), (error: Error) => /DATABASE_URL is a public address, so add sslmode=require/.test(error.message) && !error.message.includes('hunter2'));
  }
  assert.throws(() => check('not a url hunter2'), (error: Error) => /is not a database URL/.test(error.message) && !error.message.includes('hunter2'));
  for (const target of [at('127.0.0.1:55432'), at('[::1]'), at('postgres.railway.internal:5432'), at('db.example.com', '?sslmode=require&sslaccept=strict')]) assert.equal(check(target).targetUrl, target);
});

test('refuses two connections to the same database', { skip }, async () => {
  await assert.rejects(runCopy(mycroft, mycroft, { apply: false, log: quiet }), /same database/);
});

test('dry run, apply, and a second apply', { skip }, async (t) => {
  const legacyBefore = await fingerprint(legacy);
  const mycroftBefore = await fingerprint(mycroft);

  await t.test('the dry run plans the missing rows and writes nothing', async () => {
    const lines: string[] = [];
    const { plan, applied } = await runCopy(legacy, mycroft, { apply: false, log: (line) => lines.push(line) });
    assert.deepEqual(applied, []);
    const planned = Object.fromEntries(plan.tables.map((table) => [table.table, table.rows.map((row) => row.id).sort()]));
    assert.deepEqual(planned, {
      ingestion_runs: ['run-1'],
      raw_artifacts: ['raw-1'],
      result_snapshots: ['snap-1', 'snap-3'],
      candidate_votes: ['vote-1a', 'vote-1b', 'vote-2b-legacy'],
      contest_metrics: ['metric-1'],
      market_snapshots: ['ms-3', 'ms-4'],
    });
    const byTable = Object.fromEntries(plan.tables.map((table) => [table.table, table]));
    assert.equal(byTable.raw_artifacts.presentByKey, 1);
    assert.equal(byTable.result_snapshots.presentByKey, 1);
    assert.equal(byTable.candidate_votes.presentByKey, 1);
    assert.deepEqual(byTable.candidate_votes.skipped, { 'candidacy_id: candidacies row missing from Mycroft': 1 });
    assert.deepEqual(byTable.market_snapshots.skipped, { 'contest_id: contests row missing from Mycroft': 1 });
    assert.equal(byTable.market_snapshots.presentByKey, 1);
    assert.deepEqual(byTable.market_snapshots.timeRange, ['2026-11-15T03:00:00.000000', '2026-11-15T04:00:00.000000']);
    assert(lines.some((line) => line.includes('Mode: dry run')));
    assert(lines.some((line) => line.includes('e.g. KALSHI | SENATEZZ-26-D | 2026-11-15T03:00:00.000000')));
    assert(lines.some((line) => /ingestion_runs: legacy 2, Mycroft 2/.test(line)));
    assert.deepEqual(await fingerprint(mycroft), mycroftBefore);
    assert.deepEqual(await fingerprint(legacy), legacyBefore);
  });

  await t.test('--apply copies exactly the missing rows and changes no existing row', async () => {
    const { applied } = await runCopy(legacy, mycroft, { apply: true, log: quiet });
    assert.deepEqual(
      applied.map(({ table, inserted }) => [table, inserted]),
      [['ingestion_runs', 1], ['raw_artifacts', 1], ['result_snapshots', 2], ['candidate_votes', 3], ['contest_metrics', 1], ['market_snapshots', 2]],
    );
    for (const row of applied) assert.equal(row.after, row.before + row.inserted);

    const now = await fingerprint(mycroft);
    for (const [key, hash] of mycroftBefore) assert.equal(now.get(key), hash, `${key} changed`);
    const added = [...now.keys()].filter((key) => !mycroftBefore.has(key)).sort();
    assert.deepEqual(added, [
      'candidate_votes/vote-1a',
      'candidate_votes/vote-1b',
      'candidate_votes/vote-2b-legacy',
      'contest_metrics/metric-1',
      'ingestion_runs/run-1',
      'market_snapshots/ms-3',
      'market_snapshots/ms-4',
      'raw_artifacts/raw-1',
      'result_snapshots/snap-1',
      'result_snapshots/snap-3',
    ]);
    // Copied rows equal legacy's, except the parents rewritten to Mycroft's ids.
    const legacyNow = await fingerprint(legacy);
    for (const key of ['ingestion_runs/run-1', 'raw_artifacts/raw-1', 'result_snapshots/snap-1', 'candidate_votes/vote-1a', 'contest_metrics/metric-1', 'market_snapshots/ms-3']) {
      assert.equal(now.get(key), legacyNow.get(key), `${key} differs from legacy`);
    }
    assert.deepEqual(legacyNow, legacyBefore);

    const vote = await mycroft.candidateVote.findUniqueOrThrow({ where: { id: 'vote-2b-legacy' } });
    assert.equal(vote.snapshotId, 'snap-2-mycroft');
    const snap3 = await mycroft.resultSnapshot.findUniqueOrThrow({ where: { id: 'snap-3' } });
    assert.equal(snap3.rawArtifactId, 'raw-2-mycroft');
    const raw1 = await mycroft.rawArtifact.findUniqueOrThrow({ where: { id: 'raw-1' } });
    assert.equal(raw1.payloadByteSize, 9007199254740993n);
    assert.deepEqual(raw1.metadata, { page: 1, nested: { ok: true } });
    const ms3 = await mycroft.marketSnapshot.findUniqueOrThrow({ where: { id: 'ms-3' } });
    assert.equal(ms3.volume?.toString(), '123456789012345.67');
    assert.equal(ms3.capturedHour.toISOString(), hour(3).toISOString());
    const run9 = await mycroft.ingestionRun.findUnique({ where: { id: 'run-9' } });
    assert(run9, 'Mycroft-only rows stay');
  });

  await t.test('a second --apply copies nothing', async () => {
    const beforeSecond = await fingerprint(mycroft);
    const { plan, applied } = await runCopy(legacy, mycroft, { apply: true, log: quiet });
    for (const table of plan.tables) assert.equal(table.rows.length, 0, `${table.table} planned rows again`);
    for (const row of applied) assert.equal(row.inserted, 0);
    assert.deepEqual(await fingerprint(mycroft), beforeSecond);
  });

  await t.test('a table that inserts fewer rows than planned rolls back whole', async () => {
    await mycroft.$executeRawUnsafe(`DELETE FROM market_snapshots WHERE id IN ('ms-3', 'ms-4')`);
    // Stands in for the ingestor writing the same row between the plan and the insert.
    await mycroft.$executeRawUnsafe(`CREATE FUNCTION skip_ms4() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.id = 'ms-4' THEN RETURN NULL; END IF; RETURN NEW; END $$`);
    await mycroft.$executeRawUnsafe(`CREATE TRIGGER skip_ms4 BEFORE INSERT ON market_snapshots FOR EACH ROW EXECUTE FUNCTION skip_ms4()`);
    try {
      const beforeFail = await fingerprint(mycroft);
      await assert.rejects(runCopy(legacy, mycroft, { apply: true, log: quiet }), /market_snapshots: planned 2 rows but inserted 1; rolled back/);
      assert.deepEqual(await fingerprint(mycroft), beforeFail);
    } finally {
      await mycroft.$executeRawUnsafe(`DROP TRIGGER skip_ms4 ON market_snapshots`);
      await mycroft.$executeRawUnsafe(`DROP FUNCTION skip_ms4()`);
    }
    const { applied } = await runCopy(legacy, mycroft, { apply: true, log: quiet });
    assert.equal(applied.find((row) => row.table === 'market_snapshots')?.inserted, 2);
  });

  await t.test('refuses to copy a table whose legacy columns Mycroft lacks', async () => {
    await mycroft.$executeRawUnsafe(`DELETE FROM market_snapshots WHERE id = 'ms-3'`);
    await legacy.$executeRawUnsafe(`ALTER TABLE market_snapshots ADD COLUMN legacy_only text`);
    try {
      const beforeFail = await fingerprint(mycroft);
      await assert.rejects(runCopy(legacy, mycroft, { apply: true, log: quiet }), /legacy columns missing from Mycroft \(legacy_only\)/);
      assert.deepEqual(await fingerprint(mycroft), beforeFail);
    } finally {
      await legacy.$executeRawUnsafe(`ALTER TABLE market_snapshots DROP COLUMN legacy_only`);
    }
  });
});
