/**
 * Storing and publishing civicAPI results (docs/plans/civicapi-results.md, "Store and publish").
 *
 * For each race whose numbers changed: a `ResultSnapshot` with one `CandidateVote` per candidacy and
 * unit and one `ContestMetric` per unit, published with `publishSnapshot()` in the same Serializable
 * transaction. An unchanged race writes nothing. One bad race is logged as an `IngestionError` and
 * keeps its current snapshot; the others still publish.
 *
 * Race calls come from civicAPI's own decision desk (its `winner` and `advanced` flags) and go to
 * `race_calls`, append-only: a call that disappears is retracted, never deleted.
 *
 * A count that collapses and a second winner are held back and alerted on (see `heldCount` and `syncCalls`).
 *
 * Contests and candidacies come from the ballot sync (services/ballot), which uses the same
 * civicAPI ids. A candidate who first appears mid-count gets an UNCONFIRMED candidacy.
 */
import { gzipSync } from 'node:zlib';
import { Prisma, type PrismaClient } from '@prisma/client';
import { STATE_FIPS_TO_POSTAL } from '../../../services/census/census-client.js';
import { CIVICAPI_SOURCE_KEY } from '../../../services/ballot/ballot-sync.js';
import { normalizedName } from '../../../services/ballot/civicapi-ballot.js';
import { reportAlert } from '../../../services/monitoring/sentry.js';
import { nameParts } from '../../../utils/person-name.js';
import { certifiedSelect, electedOnVotes, isCertified } from '../final-status.js';
import { publishSnapshot } from '../publication.js';
import type { ResultsParseIssue } from '../parser.js';
import { diskArtifactStore, type ArtifactStore } from '../artifact-store.js';
import { sha256, type FetchedDocument } from './client.js';
import { calledCandidates, raceSignature, totalVotes, type CandidateTally, type ParsedDocument, type RaceUpdate } from './parser.js';

export const COUNTY_GEOGRAPHY_VERSION = 'counties-fips';
const COUNTY_GEOGRAPHY_SOURCE = 'https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html';
// A call must be missing from this many documents in a row before it is retracted, so one odd poll never shows as a retraction.
const RETRACT_AFTER_MISSES = 2;
// Counts move both ways as states correct them, but a race that has this many votes does not lose half of them. Such a
// document is held until this many in a row agree; one without any votes is held until votes are back.
const DROP_CHECK_FROM = 1_000;
const DROP_CONFIRMATIONS = 3;

export interface IngestOptions {
  /** Keep civicAPI's rehearsal numbers (`test_data: true`). Testing only; never in production. */
  acceptTestData: boolean;
  /** Where gzipped payloads go on disk, when no `artifactStore` is given. */
  artifactDir: string;
  /** Where gzipped payloads go (the bucket, when configured); `artifactDir` on disk otherwise. */
  artifactStore?: ArtifactStore;
  parserVersion: string;
  /**
   * Stamp every snapshot with the time its document was fetched, as aggregates already are. Finals passes set it:
   * after election night civicAPI's `last_updated` changes on every request, so it says nothing about the count.
   */
  stampWithFetchTime?: boolean;
}

interface ContestState {
  id: string;
  label: string;
  officeType: 'SENATE' | 'HOUSE';
  stateCode: string | null;
  candidacies: Map<string, string>;
  currentSignature: string | null;
  currentSnapshotIsTest: boolean;
  /** The current snapshot's "as of" time: a detail document's `last_updated`, or the cycle time for an aggregate. */
  currentSourceUpdatedAt: Date | null;
  /** civicAPI's own `last_updated` on the document behind the current snapshot. */
  currentDocumentTime: Date | null;
  /** The document kind the current snapshot came from (each race takes snapshots from one kind; see the tiers). */
  currentKind: ParsedDocument['kind'] | null;
  activeCalls: Array<{ id: string; candidacyId: string; kind: 'WINNER' | 'ADVANCED'; calledAtSource: boolean; isTestData: boolean }>;
  /** The race-level totals behind the current snapshot (`totalsSignature`), and when they last changed (#136). */
  currentTotals: string | null;
  currentTotal: number;
  currentCountChangedAt: Date | null;
}

export interface CycleContext {
  sourceId: string;
  /** By civicAPI election_id. */
  contests: Map<string, ContestState>;
}

export interface IngestOutcome {
  published: string[];
  unchanged: number;
  rejected: Array<{ label: string; reason: string }>;
  callsMade: string[];
  callsRetracted: string[];
  /** Calls and changes to calls the feed sent that were not taken, each in a sentence. */
  callsHeld: string[];
  /** Races whose new call has no civicAPI call time yet; a detail fetch can supply it. */
  needCallTime: string[];
  warnings: string[];
  /** Something waits for the next document to confirm it, so that one must be read even if it is the same as this. */
  recheck: boolean;
}

/**
 * State the ingestor keeps between cycles: reporting unit ids, county geography ids, and how many
 * documents in a row each active call has been missing from.
 */
export class IngestMemory {
  readonly units = new Map<string, string>();
  readonly counties = new Map<string, string>();
  countyVersionId: string | null = null;
  readonly callMisses = new Map<string, number>();
  /** Call differences on certified races already warned about, so the loop does not repeat one every cycle. */
  readonly certifiedCallWarnings = new Set<string>();
  testDataPurged = false;
  /** Documents in a row with far fewer votes than the race's current snapshot, by contest. */
  readonly drops = new Map<string, number>();
  /** Counts and calls held back that an alert already went out for. */
  readonly heldAlerts = new Set<string>();
  /** Documents whose upload failed, by `RawArtifact` id, tried again at the end of every pass; the newest `MAX_UNSTORED`. */
  readonly unstored = new Map<string, Pick<FetchedDocument, 'bytes' | 'sha256'>>();
  /** Uploads are failing and an alert went out; cleared once one works again. */
  storeAlerted = false;
}

const MAX_UNSTORED = 20;

/** A certified count is replaced only by an admin's entry (#153), never by the feed. */
export class CertifiedCountError extends Error {}
/** A count held back as not believable yet; the message says why. */
class HeldCountError extends Error {}

const SIGNATURE_PREFIX = 'sig:';
const signatureId = (update: RaceUpdate) => `${SIGNATURE_PREFIX}${sha256(raceSignature(update)).slice(0, 32)}`;

/** The civicAPI source row; the ballot sync creates it. */
export async function civicSource(db: PrismaClient) {
  return db.dataSource.findUnique({ where: { key: CIVICAPI_SOURCE_KEY } });
}

/** Everything one cycle needs about civicAPI's contests, in three queries. */
export async function loadCycleContext(db: PrismaClient, sourceId: string): Promise<CycleContext> {
  const rows = await db.contest.findMany({
    where: { sourceId, sourceContestId: { not: null } },
    select: {
      id: true, sourceContestId: true, office: true, stateCode: true, districtCode: true,
      candidacies: { where: { sourceId }, select: { id: true, sourceCandidateId: true } },
      currentSnapshot: {
        select: {
          sourceSnapshotId: true, sourceUpdatedAt: true, isTestData: true, countChangedAt: true, publishedAt: true,
          rawArtifact: { select: { metadata: true, sourceUpdatedAt: true } },
          candidateVotes: { where: { voteType: 'TOTAL', reportingUnit: { parentId: null } }, select: { candidacyId: true, votes: true } },
          contestMetrics: { where: { reportingUnit: { parentId: null } }, select: { votesCounted: true } },
        },
      },
      raceCalls: { where: { retractedAt: null }, select: { id: true, candidacyId: true, kind: true, calledAtSource: true, isTestData: true } },
    },
  });
  const contests = new Map<string, ContestState>();
  for (const row of rows) {
    const officeType = row.office === 'US_SENATE' ? 'SENATE' : 'HOUSE';
    contests.set(row.sourceContestId!, {
      id: row.id,
      label: officeType === 'SENATE' ? `${row.stateCode}-SEN` : `${row.stateCode}-${row.districtCode}`,
      officeType,
      stateCode: row.stateCode,
      candidacies: new Map(row.candidacies.flatMap((candidacy) => (candidacy.sourceCandidateId ? [[candidacy.sourceCandidateId, candidacy.id] as const] : []))),
      currentSignature: row.currentSnapshot?.sourceSnapshotId ?? null,
      currentSnapshotIsTest: row.currentSnapshot?.isTestData ?? false,
      currentSourceUpdatedAt: row.currentSnapshot?.sourceUpdatedAt ?? null,
      currentDocumentTime: row.currentSnapshot?.rawArtifact?.sourceUpdatedAt ?? row.currentSnapshot?.sourceUpdatedAt ?? null,
      currentKind: documentKind(row.currentSnapshot?.rawArtifact?.metadata),
      activeCalls: row.raceCalls,
      currentTotals: row.currentSnapshot
        ? totalsSignature(row.currentSnapshot.candidateVotes.map((vote) => [vote.candidacyId, vote.votes]), row.currentSnapshot.contestMetrics[0]?.votesCounted ?? null)
        : null,
      currentTotal: Number(row.currentSnapshot?.contestMetrics[0]?.votesCounted ?? 0),
      currentCountChangedAt: row.currentSnapshot?.countChangedAt ?? row.currentSnapshot?.publishedAt ?? null,
    });
  }
  return { sourceId, contests };
}

/** The race-level totals only (each candidacy's votes and the total), so county detail alone is not a change in the count. */
export function totalsSignature(votes: Array<[string, bigint | number]>, total: bigint | number | null): string {
  return [...votes.map(([candidacyId, count]) => `${candidacyId}=${count}`).sort(), `total=${total ?? ''}`].join(',');
}

/** `aggregate` or `detail`, from the metadata `recordArtifact` writes. */
function documentKind(metadata: Prisma.JsonValue | undefined): ParsedDocument['kind'] | null {
  const kind = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata.kind : null;
  return kind === 'aggregate' || kind === 'detail' ? kind : null;
}

/** True when a race's numbers differ from its current snapshot (or the snapshot is rehearsal data and this is not). */
export function hasChanged(update: RaceUpdate, contest: ContestState, testData: boolean) {
  return contest.currentSignature !== signatureId(update) || contest.currentSnapshotIsTest !== testData;
}

const UNSTORED = 'unstored:';

/** The gzipped payload, in the bucket or on disk. A failed write is logged; the database rows still record its hash. */
export async function storePayload(options: Pick<IngestOptions, 'artifactStore' | 'artifactDir'>, doc: Pick<FetchedDocument, 'bytes' | 'sha256'>): Promise<{ storageKey: string; stored: boolean }> {
  const name = `sha256/${doc.sha256}.json.gz`;
  const store = options.artifactStore ?? diskArtifactStore(options.artifactDir);
  try {
    return { storageKey: await store.put(name, gzipSync(doc.bytes)), stored: true };
  } catch (error) {
    console.warn(`[civicapi] Could not store payload ${doc.sha256} (${store.describe}): ${error instanceof Error ? error.message : error}`);
    return { storageKey: `${UNSTORED}${name}`, stored: false };
  }
}

type ArtifactRow = { id: string; metadata: Prisma.JsonValue };

/** Stores a document that an earlier try could not, and points its row at the copy. */
async function storeAgain(db: PrismaClient, memory: IngestMemory, artifact: ArtifactRow, doc: Pick<FetchedDocument, 'bytes' | 'sha256'>, options: IngestOptions): Promise<boolean> {
  const { storageKey, stored } = await storePayload(options, doc);
  if (!stored) return false;
  await db.rawArtifact.update({ where: { id: artifact.id }, data: { storageKey, metadata: { ...(artifact.metadata as Prisma.JsonObject | null), stored: true } } });
  memory.unstored.delete(artifact.id);
  memory.storeAlerted = false;
  return true;
}

/** Tries the uploads that failed again. Stops at the first failure: the store is still down. */
export async function retryUnstored(db: PrismaClient, memory: IngestMemory, options: IngestOptions): Promise<void> {
  for (const [id, doc] of [...memory.unstored]) {
    const artifact = await db.rawArtifact.findUnique({ where: { id }, select: { id: true, metadata: true } });
    if (!artifact) memory.unstored.delete(id);
    else if (!await storeAgain(db, memory, artifact, doc, options)) return;
  }
}

/** One `RawArtifact` per document that changed something, deduplicated on its hash. */
async function recordArtifact(db: PrismaClient, memory: IngestMemory, sourceId: string, runId: string, doc: FetchedDocument, parsed: ParsedDocument, options: IngestOptions) {
  const existing = await db.rawArtifact.findUnique({ where: { sourceId_contentSha256: { sourceId, contentSha256: doc.sha256! } }, select: { id: true, metadata: true, storageKey: true } });
  if (existing) {
    if (existing.storageKey.startsWith(UNSTORED)) await storeAgain(db, memory, existing, doc, options);
    return existing.id;
  }
  const { storageKey, stored } = await storePayload(options, doc);
  const artifact = await db.rawArtifact.create({
    data: {
      sourceId, ingestionRunId: runId, status: 'VALIDATED', storageKey, contentSha256: doc.sha256!,
      contentType: doc.contentType ?? 'application/json', payloadByteSize: BigInt(doc.bytes.byteLength), sourceUrl: doc.sourceUrl,
      sourceUpdatedAt: parsed.lastUpdated ? new Date(parsed.lastUpdated) : null, fetchedAt: new Date(doc.fetchedAt),
      httpStatus: doc.httpStatus, etag: doc.etag ?? null, lastModified: doc.lastModified ?? null, isMock: false,
      metadata: { kind: parsed.kind, testData: parsed.testData, stored, races: parsed.races.length },
    },
    select: { id: true },
  });
  if (!stored) {
    // Publishing goes on: the row has the hash and the snapshot has the numbers.
    memory.unstored.set(artifact.id, { bytes: doc.bytes, sha256: doc.sha256 });
    if (memory.unstored.size > MAX_UNSTORED) memory.unstored.delete(memory.unstored.keys().next().value!);
    if (!memory.storeAlerted) reportAlert('results-document-not-stored', 'A results source document could not be stored. Results still publish; the upload is tried again after every pass', { sha256: doc.sha256 ?? null });
    memory.storeAlerted = true;
  }
  return artifact.id;
}

async function countyGeography(tx: Prisma.TransactionClient, memory: IngestMemory, fips: string, name: string): Promise<string | null> {
  const cached = memory.counties.get(fips);
  if (cached) return cached;
  if (!memory.countyVersionId) {
    const version = await tx.geographyVersion.upsert({
      where: { name: COUNTY_GEOGRAPHY_VERSION },
      // The list grows as counties report; the hash names the version, not its contents.
      create: { name: COUNTY_GEOGRAPHY_VERSION, vintage: '2020', sourceUrl: COUNTY_GEOGRAPHY_SOURCE, sha256: sha256(COUNTY_GEOGRAPHY_VERSION) },
      update: {},
      select: { id: true },
    });
    memory.countyVersionId = version.id;
  }
  const unit = await tx.geographyUnit.upsert({
    where: { versionId_type_geoid: { versionId: memory.countyVersionId, type: 'COUNTY', geoid: fips } },
    create: { versionId: memory.countyVersionId, type: 'COUNTY', geoid: fips, name, countyFips: fips, stateCode: STATE_FIPS_TO_POSTAL[fips.slice(0, 2)] ?? null },
    update: {},
    select: { id: true },
  });
  memory.counties.set(fips, unit.id);
  return unit.id;
}

async function reportingUnit(
  tx: Prisma.TransactionClient,
  memory: IngestMemory,
  sourceId: string,
  unit: { sourceUnitId: string; name: string; type: 'STATE' | 'DISTRICT' | 'COUNTY'; parentId: string | null; geographyUnitId: string | null },
): Promise<string> {
  const cached = memory.units.get(unit.sourceUnitId);
  if (cached) return cached;
  const row = await tx.reportingUnit.upsert({
    where: { sourceId_sourceUnitId: { sourceId, sourceUnitId: unit.sourceUnitId } },
    create: { sourceId, ...unit },
    update: {},
    select: { id: true },
  });
  memory.units.set(unit.sourceUnitId, row.id);
  return row.id;
}

/** The candidacy for a tally; a candidate civicAPI adds mid-count gets an UNCONFIRMED one. */
async function candidacyFor(tx: Prisma.TransactionClient, sourceId: string, contest: ContestState, candidate: CandidateTally, warnings: string[]): Promise<string> {
  const known = contest.candidacies.get(candidate.sourceCandidateId);
  if (known) return known;
  const parts = nameParts(candidate.name);
  const person = await tx.person.create({
    data: { displayName: candidate.name, normalizedName: candidate.name.toLowerCase(), firstName: parts?.first ?? null, lastName: parts?.last ?? null },
    select: { id: true },
  });
  const party = candidate.party
    ? await tx.party.upsert({
      where: { name_sourceCode: { name: candidate.party, sourceCode: CIVICAPI_SOURCE_KEY } },
      create: { name: candidate.party, abbreviation: candidate.partyCode, sourceCode: CIVICAPI_SOURCE_KEY },
      update: {},
      select: { id: true },
    })
    : null;
  const created = await tx.candidacy.create({
    data: {
      personId: person.id, contestId: contest.id, sourceId, sourceCandidateId: candidate.sourceCandidateId, partyId: party?.id ?? null,
      ballotName: candidate.name, ballotStatus: candidate.writeIn ? 'WRITE_IN' : 'UNCONFIRMED', isIncumbent: candidate.isIncumbent,
    },
    select: { id: true },
  });
  warnings.push(`${contest.label}: new candidate ${candidate.name} (${candidate.party ?? 'no party'}) added as unconfirmed`);
  return created.id;
}

const reportingStatus = (votes: number, percentReporting: number | null) =>
  percentReporting === 100 ? 'COMPLETE' as const
    : votes === 0 && !percentReporting ? 'NOT_STARTED' as const
      : 'PARTIAL' as const;

const decimal = (value: number | null) => (value === null ? null : new Prisma.Decimal(value));

/** Why this document's count is not believed yet, or null. A held race keeps its snapshot and its calls. */
function heldCount(memory: IngestMemory, contest: ContestState, update: RaceUpdate, testData: boolean): string | null {
  const total = totalVotes(update);
  const before = contest.currentTotal;
  if (contest.currentSnapshotIsTest !== testData || before === 0 || (total > 0 && (before < DROP_CHECK_FROM || total >= before / 2))) {
    memory.drops.delete(contest.id);
    return null;
  }
  const seen = total === 0 ? 0 : (memory.drops.get(contest.id) ?? 0) + 1;
  if (total === 0 || seen >= DROP_CONFIRMATIONS) memory.drops.delete(contest.id);
  else memory.drops.set(contest.id, seen);
  if (seen >= DROP_CONFIRMATIONS) return null;
  return total === 0 ? `held: the count went from ${before} votes to none` : `held: the count fell from ${before} votes to ${total}; it publishes once ${DROP_CONFIRMATIONS} documents in a row say so`;
}

/** One alert per race and kind of problem, however many documents repeat it. */
function alertHeld(memory: IngestMemory, kind: 'count' | 'call', label: string, reason: string) {
  const key = `${kind}:${label}`;
  if (memory.heldAlerts.has(key)) return;
  memory.heldAlerts.add(key);
  reportAlert(`results-${kind}-held`, `civicAPI sent a ${kind} that was held back`, { race: label, reason });
}

/** Writes and publishes one race's snapshot. Throws to reject the race. */
async function publishRace(
  db: PrismaClient,
  memory: IngestMemory,
  ctx: CycleContext,
  contest: ContestState,
  update: RaceUpdate,
  meta: { runId: string; artifactId: string; payloadSha256: string; sourceUpdatedAt: Date; testData: boolean; totals?: string; countChangedAt?: Date },
  warnings: string[],
): Promise<void> {
  const votes = totalVotes(update);
  const status = reportingStatus(votes, update.percentReporting);
  await db.$transaction(async (tx) => {
    // Read here, not from the cycle's context: an editor may certify the race while a pass is running.
    const current = await tx.contest.findUnique({ where: { id: contest.id }, select: certifiedSelect });
    if (current && isCertified(current)) throw new CertifiedCountError();
    const held = heldCount(memory, contest, update, meta.testData);
    if (held) throw new HeldCountError(held);
    const rootId = await reportingUnit(tx, memory, ctx.sourceId, {
      sourceUnitId: `race:${update.sourceContestId}`, name: update.name, type: update.race.officeType === 'SENATE' ? 'STATE' : 'DISTRICT', parentId: null, geographyUnitId: null,
    });
    const units: Array<{ id: string; candidates: CandidateTally[]; otherVotes: number; percentReporting: number | null }> = [
      { id: rootId, candidates: update.candidates, otherVotes: update.otherVotes, percentReporting: update.percentReporting },
    ];
    for (const county of update.counties ?? []) {
      const geographyUnitId = await countyGeography(tx, memory, county.fips, county.name);
      const id = await reportingUnit(tx, memory, ctx.sourceId, {
        sourceUnitId: `race:${update.sourceContestId}:county:${county.fips}`,
        // A county split across districts is one unit per district, named as a part.
        name: update.race.officeType === 'HOUSE' ? `${county.name} (part)` : county.name,
        type: 'COUNTY', parentId: rootId, geographyUnitId,
      });
      units.push({ id, candidates: county.candidates, otherVotes: county.otherVotes, percentReporting: county.percentReporting });
    }

    const candidacyIds = new Map<string, string>();
    for (const candidate of update.candidates) {
      candidacyIds.set(candidate.sourceCandidateId, await candidacyFor(tx, ctx.sourceId, contest, candidate, warnings));
    }

    // The count changed when the race-level totals differ; a snapshot that only adds counties keeps the old time.
    const totals = totalsSignature(update.candidates.map((candidate) => [candidacyIds.get(candidate.sourceCandidateId)!, candidate.votes]), votes);
    const countChangedAt = totals === contest.currentTotals && contest.currentCountChangedAt ? contest.currentCountChangedAt : meta.sourceUpdatedAt;
    meta.totals = totals;
    meta.countChangedAt = countChangedAt;
    const snapshot = await tx.resultSnapshot.create({
      data: {
        countChangedAt,
        contestId: contest.id, sourceId: ctx.sourceId, ingestionRunId: meta.runId, rawArtifactId: meta.artifactId,
        sourceSnapshotId: signatureId(update), payloadSha256: meta.payloadSha256, publicationStatus: 'STAGED',
        reportingStatus: status, certification: 'UNOFFICIAL', sourceUpdatedAt: meta.sourceUpdatedAt,
        isPartial: status !== 'COMPLETE', isMock: false, isTestData: meta.testData,
        notes: meta.testData ? 'civicAPI TEST DATA: rehearsal numbers, not election results.' : null,
      },
      select: { id: true },
    });
    const voteRows: Prisma.CandidateVoteCreateManyInput[] = [];
    const metricRows: Prisma.ContestMetricCreateManyInput[] = [];
    for (const unit of units) {
      for (const candidate of unit.candidates) {
        const candidacyId = candidacyIds.get(candidate.sourceCandidateId);
        if (!candidacyId) {
          // A county row whose name matches no one at race level; its votes stay in the county total.
          warnings.push(`${contest.label}: county candidate ${candidate.name} matches no race candidate; counted in the total only`);
          continue;
        }
        voteRows.push({
          snapshotId: snapshot.id, candidacyId, reportingUnitId: unit.id, voteType: 'TOTAL',
          votes: BigInt(candidate.votes), sourceVotePercentage: decimal(candidate.percent),
        });
      }
      metricRows.push({
        snapshotId: snapshot.id, reportingUnitId: unit.id, votesCounted: BigInt(totalVotes(unit)),
        // civicAPI gives an estimated share only; counts stay null and are never invented.
        reportingPercentage: decimal(unit.percentReporting), isComplete: unit.percentReporting === 100,
      });
    }
    await tx.candidateVote.createMany({ data: voteRows });
    await tx.contestMetric.createMany({ data: metricRows });
    await publishSnapshot(tx, contest.id, snapshot.id);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
}

/** The candidacies of the candidate a race's certified votes elect; empty when they do not settle it. */
async function certifiedWinner(db: PrismaClient, contestId: string): Promise<Set<string>> {
  const contest = await db.contest.findUniqueOrThrow({
    where: { id: contestId },
    select: {
      stateCode: true,
      candidacies: { select: { id: true, ballotName: true, person: { select: { displayName: true } } } },
      raceCalls: { where: { retractedAt: null, kind: 'ADVANCED' }, select: { id: true }, take: 1 },
      rankedChoiceRounds: { select: { id: true }, take: 1 },
      currentSnapshot: {
        select: {
          certification: true,
          candidateVotes: { where: { voteType: 'TOTAL', reportingUnit: { parentId: null } }, select: { candidacyId: true, votes: true } },
          contestMetrics: { where: { reportingUnit: { parentId: null } }, select: { votesCounted: true } },
        },
      },
    },
  });
  const snapshot = contest.currentSnapshot;
  if (snapshot?.certification !== 'CERTIFIED') return new Set();
  const names = new Map(contest.candidacies.map((candidacy) => [candidacy.id, candidacy.ballotName ?? candidacy.person.displayName]));
  const votes = snapshot.candidateVotes.map((vote) => ({ name: names.get(vote.candidacyId) ?? vote.candidacyId, votes: Number(vote.votes) }));
  const elected = electedOnVotes({
    stateCode: contest.stateCode, hasAdvancedCall: contest.raceCalls.length > 0, hasFinalRound: contest.rankedChoiceRounds.length > 0, votes,
    totalVotes: Number(snapshot.contestMetrics[0]?.votesCounted ?? votes.reduce((sum, row) => sum + row.votes, 0)),
  });
  return new Set([...names].filter(([, name]) => normalizedName(name) === elected).map(([id]) => id));
}

/**
 * Records civicAPI's calls for one race: new ones are added, ones missing from
 * `RETRACT_AFTER_MISSES` documents in a row are retracted. A detail document's `called_at`
 * replaces a first-seen time. A certified race takes a winner call only for the candidate its certified
 * votes elect, in place of any other; it keeps its calls through every other difference, which is a warning.
 */
async function syncCalls(
  db: PrismaClient,
  memory: IngestMemory,
  ctx: CycleContext,
  contest: ContestState,
  update: RaceUpdate,
  meta: { artifactId: string | null; testData: boolean; now: Date },
  outcome: IngestOutcome,
) {
  const wanted = calledCandidates(update)
    .map((call) => ({ ...call, candidacyId: contest.candidacies.get(call.sourceCandidateId) }))
    .filter((call): call is typeof call & { candidacyId: string } => Boolean(call.candidacyId));
  const active = contest.activeCalls.filter((call) => call.isTestData === meta.testData);
  const same = (a: { candidacyId: string; kind: string }, b: { candidacyId: string; kind: string }) => a.candidacyId === b.candidacyId && a.kind === b.kind;
  const dropped = active.filter((call) => !wanted.some((item) => same(item, call)));
  const added = wanted.filter((call) => !active.some((item) => same(item, call)));
  // The certified count confirms the feed's winner, so a call for someone else goes at once.
  let confirmed = false;
  if (dropped.length > 0 || added.length > 0) {
    // Read here, not from the cycle's context: an editor may certify the race while a pass is running.
    const current = await db.contest.findUnique({ where: { id: contest.id }, select: certifiedSelect });
    if (current && isCertified(current)) {
      const called = calledCandidates(update);
      const winnerNames = new Set(update.candidates.filter((candidate) => candidate.winner).map((candidate) => normalizedName(candidate.name)));
      if (!meta.testData && winnerNames.size === 1 && called.every((call) => call.kind === 'WINNER') && wanted.length === called.length) {
        const elected = await certifiedWinner(db, contest.id);
        confirmed = wanted.every((call) => elected.has(call.candidacyId));
      }
    }
    if (current && isCertified(current) && !confirmed) {
      const describe = (calls: Array<{ candidacyId: string; kind: string }>) => calls.map((call) => {
        const sourceId = [...contest.candidacies].find(([, id]) => id === call.candidacyId)?.[0];
        return `${update.candidates.find((candidate) => candidate.sourceCandidateId === sourceId)?.name ?? 'a candidate it no longer lists'} (${call.kind.toLowerCase()})`;
      }).join(', ');
      const difference = [added.length > 0 ? `now calls ${describe(added)}` : '', dropped.length > 0 ? `no longer calls ${describe(dropped)}` : ''].filter(Boolean).join(' and ');
      const warning = `${contest.label}: certified; civicAPI ${difference}. Its calls were left as they are; compare them with the state's page`;
      outcome.callsHeld.push(warning);
      if (!memory.certifiedCallWarnings.has(warning)) outcome.warnings.push(warning);
      memory.certifiedCallWarnings.add(warning);
      return;
    }
  }
  for (const call of active) {
    if (!dropped.includes(call)) {
      memory.callMisses.delete(call.id);
      if (!call.calledAtSource && update.calledAt) {
        await db.raceCall.update({ where: { id: call.id }, data: { calledAt: new Date(update.calledAt), calledAtSource: true } });
        call.calledAtSource = true;
      }
      continue;
    }
    const misses = (memory.callMisses.get(call.id) ?? 0) + 1;
    memory.callMisses.set(call.id, misses);
    if (misses < RETRACT_AFTER_MISSES && !confirmed) {
      outcome.recheck = true;
      continue;
    }
    await db.raceCall.update({ where: { id: call.id }, data: { retractedAt: meta.now } });
    memory.callMisses.delete(call.id);
    contest.activeCalls = contest.activeCalls.filter((item) => item.id !== call.id);
    outcome.callsRetracted.push(`${contest.label} ${call.kind.toLowerCase()} call retracted`);
  }
  // A federal race has one winner. A second one waits until the feed drops the first, whose call is then retracted above.
  // Names are compared because a candidate on two party lines can have an id for each.
  const nameOf = (candidacyId: string) => {
    const candidate = update.candidates.find((item) => contest.candidacies.get(item.sourceCandidateId) === candidacyId);
    return candidate ? normalizedName(candidate.name) : candidacyId;
  };
  const winners = new Set([...wanted, ...contest.activeCalls.filter((call) => call.isTestData === meta.testData)].filter((call) => call.kind === 'WINNER').map((call) => nameOf(call.candidacyId)));
  for (const call of added) {
    if (call.kind === 'WINNER' && winners.size > 1) {
      const name = update.candidates.find((candidate) => candidate.sourceCandidateId === call.sourceCandidateId)?.name ?? 'a candidate';
      const warning = `${contest.label}: winner call for ${name} held back; another candidate is also marked as the winner`;
      outcome.callsHeld.push(warning);
      outcome.warnings.push(warning);
      if (new Set(wanted.filter((item) => item.kind === 'WINNER').map((item) => nameOf(item.candidacyId))).size > 1) alertHeld(memory, 'call', contest.label, 'more than one winner in one document');
      continue;
    }
    const created = await db.raceCall.create({
      data: {
        contestId: contest.id, candidacyId: call.candidacyId, sourceId: ctx.sourceId, kind: call.kind,
        calledAt: update.calledAt ? new Date(update.calledAt) : meta.now, calledAtSource: Boolean(update.calledAt),
        firstSeenAt: meta.now, rawArtifactId: meta.artifactId, isTestData: meta.testData,
      },
      select: { id: true },
    });
    contest.activeCalls.push({ id: created.id, candidacyId: call.candidacyId, kind: call.kind, calledAtSource: Boolean(update.calledAt), isTestData: meta.testData });
    const name = update.candidates.find((candidate) => candidate.sourceCandidateId === call.sourceCandidateId)?.name ?? 'a candidate';
    outcome.callsMade.push(`${contest.label} ${call.kind === 'WINNER' ? 'called for' : 'runoff:'} ${name}`);
    if (!update.calledAt) outcome.needCallTime.push(update.sourceContestId);
  }
}

/** Removes rehearsal snapshots and calls once civicAPI serves live numbers. */
export async function purgeTestData(db: PrismaClient, sourceId: string): Promise<{ snapshots: number; calls: number }> {
  return db.$transaction(async (tx) => {
    await tx.contest.updateMany({ where: { sourceId, currentSnapshot: { isTestData: true } }, data: { currentSnapshotId: null } });
    const calls = await tx.raceCall.deleteMany({ where: { sourceId, isTestData: true } });
    const snapshots = await tx.resultSnapshot.deleteMany({ where: { sourceId, isTestData: true } });
    return { snapshots: snapshots.count, calls: calls.count };
  }, { timeout: 60_000 });
}

/**
 * Applies one parsed document: publishes changed races in `snapshotRaces` (the races this document
 * kind owns, see the tiers) and syncs calls for every race in it.
 */
export async function ingestDocument(
  db: PrismaClient,
  memory: IngestMemory,
  ctx: CycleContext,
  doc: FetchedDocument,
  parsed: ParsedDocument,
  options: IngestOptions & { runId: string; snapshotRaces: (update: RaceUpdate) => boolean; now?: Date },
): Promise<IngestOutcome> {
  const now = options.now ?? new Date();
  const outcome: IngestOutcome = { published: [], unchanged: 0, rejected: [], callsMade: [], callsRetracted: [], callsHeld: [], needCallTime: [], warnings: [], recheck: false };
  const known = parsed.races.filter((update) => {
    if (ctx.contests.has(update.sourceContestId)) return true;
    outcome.rejected.push({ label: update.label, reason: `election_id ${update.sourceContestId} is not in the catalog; run the ballot sync (npm run sync:ballot -- --apply)` });
    return false;
  });
  const changed = known.filter((update) => options.snapshotRaces(update) && hasChanged(update, ctx.contests.get(update.sourceContestId)!, parsed.testData));
  outcome.unchanged = known.filter(options.snapshotRaces).length - changed.length;
  const anyCalls = known.some((update) => calledCandidates(update).length > 0 || ctx.contests.get(update.sourceContestId)!.activeCalls.length > 0);
  const artifactId = changed.length > 0 || anyCalls ? await recordArtifact(db, memory, ctx.sourceId, options.runId, doc, parsed, options) : null;
  // civicAPI's own time for this document: one race's for a detail document, the whole feed's for an aggregate.
  const documentTime = new Date(parsed.lastUpdated ?? doc.fetchedAt);
  // The snapshot's "as of" time. A detail document's last_updated is its race's own. An aggregate's is feed-wide
  // and need not follow the counts: on Nov 3 both aggregates still read Oct 23 while detail documents were current.
  // So an aggregate snapshot is stamped with the cycle that first saw its numbers, within one poll of the change.
  // A finals pass stamps detail documents the same way, with the time it fetched them (`stampWithFetchTime`).
  const sourceUpdatedAt = parsed.kind === 'aggregate' || options.stampWithFetchTime ? now : documentTime;

  const held = new Set<RaceUpdate>();
  // An unchanged race is one the feed agrees with, so its next drop starts counting from one again.
  for (const update of known) if (options.snapshotRaces(update) && !changed.includes(update)) memory.drops.delete(ctx.contests.get(update.sourceContestId)!.id);
  for (const update of changed) {
    const contest = ctx.contests.get(update.sourceContestId)!;
    const sameKind = contest.currentKind === parsed.kind;
    // A document older than the one of the same kind behind the current snapshot is a stale copy served late.
    const stale = sameKind && contest.currentDocumentTime !== null && documentTime < contest.currentDocumentTime;
    // Across kinds only the "as of" times compare, as publishSnapshot() does.
    const behind = !sameKind && contest.currentSourceUpdatedAt !== null && sourceUpdatedAt < contest.currentSourceUpdatedAt;
    if ((stale || behind) && !contest.currentSnapshotIsTest) {
      if (behind && contest.currentKind) {
        // The race joined tier A after a restart: its detail document's own time is older than the cycle that
        // stamped its aggregate snapshot, so it keeps its current numbers until it next changes. (The other way,
        // detail to aggregate, always publishes: the cycle time is newer.) Nothing failed validation, so this is no rejection.
        outcome.warnings.push(`${update.label}: kept its ${contest.currentKind} snapshot; the ${parsed.kind} document is older (the race changed tiers) and publishes once the race next changes`);
        continue;
      }
      outcome.rejected.push({ label: update.label, reason: 'this document is older than the race’s current snapshot' });
      continue;
    }
    try {
      const meta: Parameters<typeof publishRace>[5] = { runId: options.runId, artifactId: artifactId!, payloadSha256: doc.sha256!, sourceUpdatedAt, testData: parsed.testData };
      await publishRace(db, memory, ctx, contest, update, meta, outcome.warnings);
      contest.currentTotals = meta.totals ?? null;
      contest.currentTotal = totalVotes(update);
      memory.heldAlerts.delete(`count:${update.label}`);
      contest.currentCountChangedAt = meta.countChangedAt ?? sourceUpdatedAt;
      contest.currentSignature = signatureId(update);
      contest.currentSnapshotIsTest = parsed.testData;
      contest.currentSourceUpdatedAt = sourceUpdatedAt;
      contest.currentDocumentTime = documentTime;
      contest.currentKind = parsed.kind;
      outcome.published.push(update.label);
    } catch (error) {
      // Unit and geography ids cached inside a rolled-back transaction may not exist.
      memory.units.clear();
      memory.counties.clear();
      memory.countyVersionId = null;
      if (error instanceof CertifiedCountError) {
        outcome.warnings.push(`${update.label}: certified; civicAPI's numbers have changed since and were not published. Compare them with the state's page`);
        continue;
      }
      if (error instanceof HeldCountError) {
        held.add(update);
        outcome.recheck = true;
        alertHeld(memory, 'count', update.label, error.message);
      }
      // The database refused the write, for example because an editor saved a certification at the same moment. The
      // document is fine, so it must be read again even when the feed says it has not changed.
      if (error instanceof Prisma.PrismaClientKnownRequestError) outcome.recheck = true;
      outcome.rejected.push({ label: update.label, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const update of known) {
    if (held.has(update)) continue;
    try {
      await syncCalls(db, memory, ctx, ctx.contests.get(update.sourceContestId)!, update, { artifactId, testData: parsed.testData, now }, outcome);
    } catch (error) {
      outcome.rejected.push({ label: update.label, reason: `race call: ${error instanceof Error ? error.message : error}` });
    }
  }
  return outcome;
}

/** Logs parse issues and rejected races against the run; one row per problem. */
export async function recordIssues(db: PrismaClient, runId: string, issues: ResultsParseIssue[], outcome: IngestOutcome | null, ctx: CycleContext | null) {
  const rows: Prisma.IngestionErrorCreateManyInput[] = [
    ...issues.map((issue) => ({ ingestionRunId: runId, severity: issue.severity, code: issue.code, message: issue.message.slice(0, 2000) })),
    ...(outcome?.rejected ?? []).map((item) => ({
      ingestionRunId: runId, severity: 'ERROR' as const, code: 'RACE_REJECTED', message: `${item.label}: ${item.reason}`.slice(0, 2000), recordKey: item.label,
      contestId: [...(ctx?.contests.values() ?? [])].find((contest) => contest.label === item.label)?.id ?? null,
    })),
    ...(outcome?.warnings ?? []).map((message) => ({ ingestionRunId: runId, severity: 'WARNING' as const, code: 'RESULTS_WARNING', message: message.slice(0, 2000) })),
  ];
  if (rows.length > 0) await db.ingestionError.createMany({ data: rows });
}
