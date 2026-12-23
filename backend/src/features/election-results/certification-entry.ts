/**
 * An editor's certification entries (#153, specs/007-certification-updates). One entry is one `ingestion_runs` row
 * (who, when, what), and for each race it covers a `raw_artifacts` row, a `certification_events` row and a new
 * published snapshot, all in one transaction. Nothing is edited or deleted: undoing an entry is another entry.
 *
 * The snapshot copies the count it replaces, or takes the race totals the state certified. It keeps the results
 * feed's fingerprint of the numbers behind it (`sourceSnapshotId`), so after an undo or a recount an unchanged feed
 * publishes nothing and a changed one does. The feed never replaces a certified snapshot (civicapi/ingest.ts).
 */
import { randomUUID } from 'node:crypto';
import { Prisma, type CertificationEventType, type CertificationStatus, type PrismaClient } from '@prisma/client';
import { certificationRecord, type CertificationRecord } from './certification-record.js';
import { calendarDate, CERTIFICATION_CYCLE, CertificationInputError, civicSourceId, easternDay, httpUrl, raceLabel, RECORDABLE_EVENTS, stateCode, type RecordableEvent } from './certification.js';
import { reportAlert } from '../../services/monitoring/sentry.js';
import { normalizedName } from '../../services/ballot/civicapi-ballot.js';
import { storePayload, type IngestOptions } from './civicapi/ingest.js';
import { sha256 } from './civicapi/client.js';
import { currentEvent, RANKED_CHOICE_STATES, standingEvents, voteLeader } from './final-status.js';
import { publishSnapshot } from './publication.js';

const PARSER_VERSION = 'certification/1';
const DAY_MS = 86_400_000;

/** Where each entry's own document is kept, and who made it. */
export interface EntryContext {
  by: string;
  store: Pick<IngestOptions, 'artifactStore' | 'artifactDir'>;
  now?: Date;
}

/** A race's certified totals, as the state published them. */
export interface EnteredCount {
  race: string;
  totalVotes: number;
  votes: Array<{ candidacyId: string; votes: number }>;
}

export interface EntryInput {
  state: string;
  type: RecordableEvent;
  effectiveAt: string;
  sourceUrl: string;
  notes?: string | null;
  /** Race labels (`GA-SEN`, `GA-13`); every race in the state when absent. */
  races?: string[] | null;
  counts?: EnteredCount[] | null;
}

export interface PreviewRace {
  race: string;
  contestId: string;
  /** The snapshot the preview read; recording is refused when it is no longer the current one. */
  snapshotId: string | null;
  included: boolean;
  /** Why the race is left out, or what to check before recording it. */
  reason: string | null;
  warnings: string[];
  countsFrom: 'AS_COUNTED' | 'STATE';
  /** True when no votes were counted for an unopposed candidate; show that instead of 0. */
  uncounted: boolean;
  lastUnofficialAsOf: string | null;
  lastUnofficialTotal: number | null;
  totalVotes: number | null;
  candidates: Array<{ candidacyId: string; name: string; party: string | null; lastUnofficial: number | null; votes: number; change: number | null }>;
}

const contestSelect = {
  id: true, office: true, districtCode: true, stateCode: true,
  electionEvent: { select: { electionDate: true } },
  candidacies: { select: { id: true, ballotName: true, ballotStatus: true, person: { select: { displayName: true } }, party: { select: { name: true } } } },
  certificationEvents: { include: { ingestionRun: { select: { id: true, metadata: true } } } },
  raceCalls: { where: { retractedAt: null, isTestData: false }, select: { candidacyId: true, kind: true } },
  rankedChoiceRounds: { select: { candidacyId: true, round: true, votes: true, isWinner: true, sourceUrl: true } },
  currentSnapshot: {
    select: {
      id: true, certification: true, sourceUpdatedAt: true, receivedAt: true, countChangedAt: true, isTestData: true,
      rawArtifact: { select: { metadata: true } },
      candidateVotes: { where: { voteType: 'TOTAL', reportingUnit: { parentId: null } }, select: { candidacyId: true, votes: true } },
      contestMetrics: { where: { reportingUnit: { parentId: null } }, select: { votesCounted: true } },
    },
  },
} satisfies Prisma.ContestSelect;
type EntryContest = Prisma.ContestGetPayload<{ select: typeof contestSelect }>;

const labelOf = (contest: EntryContest) => raceLabel(contest, contest.stateCode!);

async function loadContests(db: PrismaClient, where: Prisma.ContestWhereInput): Promise<EntryContest[]> {
  return db.contest.findMany({
    where: { ...where, sourceId: await civicSourceId(db), office: { in: ['US_SENATE', 'US_HOUSE'] }, electionEvent: { cycle: CERTIFICATION_CYCLE } },
    select: contestSelect,
    orderBy: [{ office: 'desc' }, { districtCode: 'asc' }],
  });
}

function totals(contest: EntryContest): { votes: Record<string, number>; total: number } | null {
  const snapshot = contest.currentSnapshot;
  if (!snapshot || snapshot.isTestData) return null;
  const votes = Object.fromEntries(snapshot.candidateVotes.map((vote) => [vote.candidacyId, Number(vote.votes)]));
  const counted = snapshot.contestMetrics[0]?.votesCounted;
  return { votes, total: counted === null || counted === undefined ? Object.values(votes).reduce((sum, count) => sum + count, 0) : Number(counted) };
}

/** The last count from the results feed: the current snapshot, or the one its certification entry was based on. */
function lastUnofficial(contest: EntryContest): CertificationRecord['lastUnofficial'] {
  const snapshot = contest.currentSnapshot!;
  const record = certificationRecord(snapshot.rawArtifact?.metadata);
  if (record) return record.lastUnofficial;
  const { votes, total } = totals(contest)!;
  return { snapshotId: snapshot.id, asOf: (snapshot.sourceUpdatedAt ?? snapshot.receivedAt).toISOString(), totalVotes: total, votes };
}

const dateLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
const standingLabel: Partial<Record<CertificationStatus, string>> = { CERTIFIED: 'certified', RECOUNT: 'in a recount', CONTESTED: 'contested' };

/** The checks that do not depend on a race. */
function readInput(input: EntryInput, now: Date) {
  if (!(input.type in RECORDABLE_EVENTS)) throw new CertificationInputError(`The entry is one of ${Object.keys(RECORDABLE_EVENTS).join(', ')}`);
  const effectiveAt = calendarDate(input.effectiveAt);
  if (easternDay.format(effectiveAt) > easternDay.format(now)) throw new CertificationInputError('The date is in the future');
  if (input.type !== 'CERTIFIED' && !input.races?.length) throw new CertificationInputError('Choose the race: only a certification can cover a whole state');
  return { effectiveAt, sourceUrl: httpUrl(input.sourceUrl), notes: input.notes?.trim() || null };
}

/** The state's numbers for one race, checked: one for every candidate, and a total that holds them. */
function enteredVotes(contest: EntryContest, count: EnteredCount): { votes: Record<string, number>; total: number } {
  const race = labelOf(contest);
  const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;
  const known = new Map(contest.candidacies.map((candidacy) => [candidacy.id, candidacy.ballotName ?? candidacy.person.displayName]));
  const votes: Record<string, number> = {};
  for (const row of count.votes) {
    if (!known.has(row.candidacyId)) throw new CertificationInputError(`${race}: a candidate is not on this race’s ballot`);
    if (row.candidacyId in votes) throw new CertificationInputError(`${race}: ${known.get(row.candidacyId)} is entered twice`);
    if (!whole(row.votes)) throw new CertificationInputError(`${race}: votes are whole numbers, 0 or more`);
    votes[row.candidacyId] = row.votes;
  }
  const missing = Object.keys(totals(contest)?.votes ?? {}).filter((id) => !(id in votes));
  if (missing.length > 0) throw new CertificationInputError(`${race}: no certified count for ${missing.map((id) => known.get(id)).join(', ')}. Enter 0 only if the state reports 0`);
  const sum = Object.values(votes).reduce((all, value) => all + value, 0);
  if (!whole(count.totalVotes) || count.totalVotes < sum) throw new CertificationInputError(`${race}: the total must be at least the candidates’ ${sum.toLocaleString('en-US')} votes`);
  return { votes, total: count.totalVotes };
}

interface PreparedRace { preview: PreviewRace; contest: EntryContest; publishes: boolean }

async function prepare(db: PrismaClient, input: EntryInput, now: Date) {
  const { effectiveAt, sourceUrl, notes } = readInput(input, now);
  const code = stateCode(input.state);
  const contests = await loadContests(db, { stateCode: code });
  if (contests.length === 0) throw new CertificationInputError(`No 2026 federal races in ${code}`);
  const wanted = input.races?.length ? new Set(input.races.map((race) => race.trim().toUpperCase())) : null;
  const labels = new Set(contests.map(labelOf));
  for (const race of [...(wanted ?? []), ...(input.counts ?? []).map((count) => count.race)]) {
    if (!labels.has(race)) throw new CertificationInputError(`No 2026 federal race ${race} in ${code}`);
  }
  if (input.type !== 'CERTIFIED' && input.type !== 'CORRECTED' && input.counts?.length) throw new CertificationInputError('Counts go with a certification');

  const races: PreparedRace[] = contests.filter((contest) => !wanted || wanted.has(labelOf(contest))).map((contest) => {
    const race = labelOf(contest);
    const locked = totals(contest);
    const standing = currentEvent(contest.certificationEvents);
    const status = standing?.certification ?? 'UNOFFICIAL';
    const later = standing !== null && standing.effectiveAt.getTime() > effectiveAt.getTime();
    if (effectiveAt.getTime() < contest.electionEvent.electionDate.getTime() + DAY_MS / 2) throw new CertificationInputError('The date is before the election');
    const count = input.counts?.find((item) => item.race === race);
    if (input.type === 'CORRECTED' && !count) throw new CertificationInputError(`${race}: enter the state’s amended counts`);

    const reason = !locked ? 'No count is stored for this race yet'
      : input.type === 'CERTIFIED' && status === 'CERTIFIED' ? `Already certified ${dateLabel.format(standing!.effectiveAt)}`
        : input.type === 'CORRECTED' && status !== 'CERTIFIED' ? 'Not certified yet: record a certification with the state’s counts'
          : input.type === 'RECOUNT_COMPLETED' && status !== 'RECOUNT' ? 'No recount is open for this race'
            : !wanted && standingLabel[status] ? `Still ${standingLabel[status]}: choose the race to certify it` : null;
    const before = locked ? lastUnofficial(contest) : null;
    const record = certificationRecord(contest.currentSnapshot?.rawArtifact?.metadata);
    const entered = count && locked ? enteredVotes(contest, count) : null;
    const same = !entered || !locked || (entered.total === locked.total && Object.entries(entered.votes).every(([id, votes]) => locked.votes[id] === votes));
    const after = entered ?? locked;
    const opposed = contest.candidacies.filter((candidacy) => candidacy.ballotStatus !== 'WRITE_IN').length > 1;
    const warnings: string[] = [];
    if (!reason && later) warnings.push(`A later entry stands (${dateLabel.format(standing.effectiveAt)}): this one is kept in the history and the site does not change`);
    if (!reason && input.type === 'CERTIFIED') {
      const winner = contest.raceCalls.some((call) => call.kind === 'WINNER');
      if (!winner && contest.raceCalls.some((call) => call.kind === 'ADVANCED') && contest.rankedChoiceRounds.length === 0) warnings.push('Went to a runoff: this certifies the first round only. Enter the runoff’s result when the state certifies it');
      if (!winner && RANKED_CHOICE_STATES.has(code) && contest.rankedChoiceRounds.length === 0) warnings.push('Not decided on first choices: enter the ranked-choice final round too');
      if (opposed && locked?.total === 0) warnings.push('Our count has no votes for this race: check the state’s page');
    }
    // Where the most votes win, the site's winner should be the candidate who leads the count being certified.
    const mostVotesWin = !RANKED_CHOICE_STATES.has(code) && contest.rankedChoiceRounds.length === 0 && !contest.raceCalls.some((call) => call.kind === 'ADVANCED');
    if (!reason && !later && RECORDABLE_EVENTS[input.type] === 'CERTIFIED' && mostVotesWin && opposed && after && after.total > 0) {
      const names = new Map(contest.candidacies.map((candidacy) => [candidacy.id, candidacy.ballotName ?? candidacy.person.displayName]));
      const winners = [...new Set(contest.raceCalls.map((call) => names.get(call.candidacyId)!))];
      const leader = voteLeader(Object.entries(after.votes).map(([id, votes]) => ({ name: names.get(id)!, votes })));
      const wrong = winners.filter((name) => normalizedName(name) !== leader?.name);
      const next = 'Get the latest count now, and again after certifying if this is still so';
      if (winners.length === 0) warnings.push(`No winner has been called: the site will show this race as certified but not called. ${next}`);
      if (wrong.length > 0) warnings.push(`The site shows ${wrong.join(' and ')} as the winner, but this count does not put them ahead. ${next}`);
    }
    return {
      contest,
      publishes: !later,
      preview: {
        race, contestId: contest.id, snapshotId: contest.currentSnapshot?.id ?? null, included: reason === null, reason, warnings,
        countsFrom: same ? record?.countsFrom ?? 'AS_COUNTED' : 'STATE',
        uncounted: !opposed && after?.total === 0,
        lastUnofficialAsOf: before?.asOf ?? null, lastUnofficialTotal: before?.totalVotes ?? null, totalVotes: after?.total ?? null,
        candidates: contest.candidacies.filter((candidacy) => after && candidacy.id in after.votes).map((candidacy) => {
          const [votes, was] = [after!.votes[candidacy.id], before!.votes[candidacy.id] ?? null];
          return { candidacyId: candidacy.id, name: candidacy.ballotName ?? candidacy.person.displayName, party: candidacy.party?.name ?? null, lastUnofficial: was, votes, change: was === null ? null : votes - was };
        }).sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name)),
      },
    };
  });
  return { code, effectiveAt, sourceUrl, notes, races };
}

/** What an entry would change, race by race. Writes nothing. */
export async function previewEntry(db: PrismaClient, input: EntryInput, now = new Date()): Promise<{ state: string; races: PreviewRace[] }> {
  const { code, races } = await prepare(db, input, now);
  return { state: code, races: races.map((race) => race.preview) };
}

interface RaceWrite {
  contestId: string;
  race: string;
  /** Null when the race had no snapshot and none is published. */
  expectedSnapshotId: string | null;
  event: { type: CertificationEventType; certification: CertificationStatus; effectiveAt: Date; notes: string | null } | null;
  /** The new snapshot: a copy of `baseId`, with the race totals replaced when `counts` is given. Null publishes nothing. */
  snapshot: {
    baseId: string;
    certification: CertificationStatus;
    counts: { votes: Record<string, number>; total: number } | null;
    record: Omit<CertificationRecord, 'kind' | 'entryId' | 'race'>;
  } | null;
}
type RoundRow = { candidacyId: string; round: number; votes: number; isWinner: boolean; sourceUrl: string };
/** A final round as the form shows it, to tell whether it changed since. */
export type LoadedRound = Omit<RoundRow, 'sourceUrl'>;
const roundsKey = (rows: LoadedRound[]) => rows.map((row) => `${row.candidacyId}:${row.round}:${row.votes}:${row.isWinner}`).sort().join(',');

/** Kept in the entry's `ingestion_runs.metadata`. */
interface EntryMetadata {
  mode: 'certification';
  action: 'RECORD' | 'UNDO' | 'FINAL_ROUND';
  state: string;
  by: string;
  type: string | null;
  effectiveAt: string | null;
  sourceUrl: string;
  notes: string | null;
  races: string[];
  undoes?: string;
  finalRound?: { contestId: string; before: RoundRow[]; after: RoundRow[] };
}

async function copySnapshot(tx: Prisma.TransactionClient, write: RaceWrite, entry: { id: string; artifactId: string; sha: string; now: Date }) {
  const { baseId, certification, counts } = write.snapshot!;
  const base = await tx.resultSnapshot.findUniqueOrThrow({
    where: { id: baseId },
    include: { candidateVotes: true, contestMetrics: { include: { reportingUnit: { select: { parentId: true } } } } },
  });
  const current = write.expectedSnapshotId === baseId ? base
    : await tx.resultSnapshot.findUniqueOrThrow({ where: { id: write.expectedSnapshotId! }, select: { sourceUpdatedAt: true, sourceSnapshotId: true } });
  const roots = base.contestMetrics.filter((metric) => metric.reportingUnit.parentId === null);
  if (roots.length !== 1) throw new Error(`${write.race}: cannot tell the race total from its parts`);
  const rootId = roots[0].reportingUnitId;
  const certified = certification === 'CERTIFIED';
  const effectiveAt = write.event?.effectiveAt ?? entry.now;
  // The date the state certified a different count, never before our count last moved nor after now.
  const changedAt = new Date(Math.min(entry.now.getTime(), Math.max(effectiveAt.getTime(), base.countChangedAt?.getTime() ?? 0)));
  const snapshot = await tx.resultSnapshot.create({
    data: {
      contestId: base.contestId, sourceId: base.sourceId, ingestionRunId: entry.id, rawArtifactId: entry.artifactId,
      sourceSnapshotId: current.sourceSnapshotId, payloadSha256: entry.sha, publicationStatus: 'STAGED', certification,
      reportingStatus: certified ? 'COMPLETE' : base.reportingStatus, isPartial: certified ? false : base.isPartial,
      // Never older than the snapshot it replaces, or publishing refuses it.
      sourceUpdatedAt: new Date(Math.max(entry.now.getTime(), current.sourceUpdatedAt?.getTime() ?? 0)),
      receivedAt: entry.now, countChangedAt: counts ? changedAt : base.countChangedAt ?? base.publishedAt, isMock: base.isMock, isTestData: false,
    },
    select: { id: true },
  });
  const kept = counts ? base.candidateVotes.filter((vote) => vote.reportingUnitId !== rootId || vote.voteType !== 'TOTAL') : base.candidateVotes;
  await tx.candidateVote.createMany({
    data: [
      ...kept.map(({ candidacyId, reportingUnitId, voteType, votes, sourceVotePercentage }) => ({ snapshotId: snapshot.id, candidacyId, reportingUnitId, voteType, votes, sourceVotePercentage })),
      ...Object.entries(counts?.votes ?? {}).map(([candidacyId, votes]) => ({ snapshotId: snapshot.id, candidacyId, reportingUnitId: rootId, voteType: 'TOTAL', votes: BigInt(votes) })),
    ],
  });
  await tx.contestMetric.createMany({
    data: base.contestMetrics.map(({ id: _id, snapshotId: _snapshotId, createdAt: _createdAt, updatedAt: _updatedAt, reportingUnit: _unit, ...metric }) => ({
      ...metric, snapshotId: snapshot.id,
      ...(metric.reportingUnitId === rootId && counts ? { votesCounted: BigInt(counts.total) } : {}),
      // The feed's estimate of the share counted does not apply to a certified total.
      ...(metric.reportingUnitId === rootId && certified ? { reportingPercentage: null, isComplete: true } : {}),
    })),
  });
  await publishSnapshot(tx, base.contestId, snapshot.id);
}

/** A write conflict with a results pass that was publishing the same race; the transaction is safe to run again. */
const isConflict = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';

async function commit(db: PrismaClient, context: EntryContext, metadata: EntryMetadata, writes: RaceWrite[]): Promise<string> {
  const now = context.now ?? new Date();
  const sourceId = await civicSourceId(db);
  const id = randomUUID();
  // One document per race: what was entered, kept like any other source document before it is used.
  const documents = await Promise.all(writes.map(async (write) => {
    const bytes = Buffer.from(JSON.stringify({ entryId: id, enteredAt: now.toISOString(), ...metadata, races: undefined, race: write.race, counts: write.snapshot?.counts ?? null, record: write.snapshot?.record ?? null }));
    const sha = sha256(bytes);
    return { write, bytes, sha, ...(await storePayload(context.store, { bytes, sha256: sha })) };
  }));
  if (documents.some(({ stored }) => !stored)) {
    reportAlert('certification-document-not-stored', 'A certification entry could not be saved to the document store. It is kept in the database instead', { entry: id });
  }
  const run = () => db.$transaction(async (tx) => {
    await tx.ingestionRun.create({
      data: {
        id, sourceId, status: 'SUCCEEDED', parserVersion: PARSER_VERSION, startedAt: now, completedAt: now, recordsFetched: writes.length, recordsAccepted: writes.length,
        metadata: metadata as unknown as Prisma.InputJsonObject,
      },
    });
    for (const { write, bytes, sha, storageKey, stored } of documents) {
      const contest = await tx.contest.findUniqueOrThrow({ where: { id: write.contestId }, select: { currentSnapshotId: true } });
      if (contest.currentSnapshotId !== write.expectedSnapshotId) throw new CertificationInputError(`${write.race}: the count changed since the preview. Preview again`);
      const record: CertificationRecord | null = write.snapshot && { kind: 'certification', entryId: id, race: write.race, ...write.snapshot.record };
      const artifact = await tx.rawArtifact.create({
        data: {
          sourceId, ingestionRunId: id, status: 'VALIDATED', storageKey, contentSha256: sha, contentType: 'application/json', payloadByteSize: BigInt(bytes.byteLength),
          sourceUrl: metadata.sourceUrl, fetchedAt: now, metadata: { ...(record ?? { entryId: id, race: write.race }), stored, ...(stored ? {} : { document: bytes.toString() }) },
        },
        select: { id: true },
      });
      if (write.event) {
        await tx.certificationEvent.create({ data: { contestId: write.contestId, sourceId, ingestionRunId: id, sourceUrl: metadata.sourceUrl, ...write.event } });
      }
      if (write.snapshot) await copySnapshot(tx, write, { id, artifactId: artifact.id, sha, now });
    }
    if (metadata.finalRound) {
      const { contestId, before } = metadata.finalRound;
      // The rounds replaced must still be the ones this entry read: an undo puts them back, and a retry may run after another save.
      const stored = await tx.rankedChoiceRound.findMany({ where: { contestId }, select: { candidacyId: true, round: true, votes: true, isWinner: true } });
      if (roundsKey(stored.map((row) => ({ ...row, votes: Number(row.votes) }))) !== roundsKey(before)) {
        throw new CertificationInputError(`${metadata.races.join(', ')}: the final round changed meanwhile. Reload the page and check it again`);
      }
      await tx.rankedChoiceRound.deleteMany({ where: { contestId } });
      await tx.rankedChoiceRound.createMany({ data: metadata.finalRound.after.map((row) => ({ ...row, contestId, votes: BigInt(row.votes) })) });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000, maxWait: 10_000 });
  for (let attempt = 1; ; attempt++) {
    try {
      await run();
      return id;
    } catch (error) {
      if (!isConflict(error) || attempt === 3) throw error;
    }
  }
}

/**
 * Records an entry for the races the preview included. `expected` is the preview's snapshot per race
 * (`contestId` to `snapshotId`): a race whose count has moved since is refused, and nothing is written.
 */
export async function recordEntry(db: PrismaClient, input: EntryInput, context: EntryContext, expected?: Record<string, string>): Promise<{ entryId: string; races: string[]; leftOut: Array<{ race: string; reason: string }> }> {
  const { code, effectiveAt, sourceUrl, notes, races } = await prepare(db, input, context.now ?? new Date());
  const included = races.filter((race) => race.preview.included);
  const leftOut = races.filter((race) => !race.preview.included).map(({ preview }) => ({ race: preview.race, reason: preview.reason! }));
  if (input.races?.length && leftOut.length > 0) throw new CertificationInputError(leftOut.map((item) => `${item.race}: ${item.reason}`).join('; '));
  if (included.length === 0) throw new CertificationInputError(`Nothing to record in ${code}: ${leftOut.map((item) => `${item.race}: ${item.reason}`).join('; ')}`);
  if (expected) {
    const moved = included.filter(({ preview }) => expected[preview.contestId] !== preview.snapshotId).map(({ preview }) => preview.race);
    if (moved.length > 0) throw new CertificationInputError(`${moved.join(', ')}: changed since the preview. Preview again`);
  }
  const certification = RECORDABLE_EVENTS[input.type];
  const writes = included.map(({ contest, publishes, preview }): RaceWrite => ({
    contestId: contest.id, race: preview.race, expectedSnapshotId: preview.snapshotId,
    event: { type: input.type, certification, effectiveAt, notes },
    snapshot: publishes ? {
      baseId: preview.snapshotId!, certification,
      counts: input.counts?.some((count) => count.race === preview.race) && preview.countsFrom === 'STATE'
        ? { votes: Object.fromEntries(preview.candidates.map((candidate) => [candidate.candidacyId, candidate.votes])), total: preview.totalVotes! } : null,
      record: { countsFrom: preview.countsFrom, replacedSnapshotId: preview.snapshotId!, lastUnofficial: lastUnofficial(contest) },
    } : null,
  }));
  const entryId = await commit(db, context, {
    mode: 'certification', action: 'RECORD', state: code, by: context.by, type: input.type, effectiveAt: effectiveAt.toISOString(), sourceUrl, notes,
    races: writes.map((write) => write.race),
  }, writes);
  return { entryId, races: writes.map((write) => write.race), leftOut };
}

/**
 * Records the round that decided a race: ranked choice's final round (AK, ME), shown beside first choices, or the
 * certified result of a runoff, which also certifies the race on `certifiedAt`. `expected` is the final round the form
 * loaded: when another editor has saved one since, the entry is refused and nothing is written.
 */
export async function recordFinalRound(db: PrismaClient, input: {
  contestId: string; round: number; sourceUrl: string; certifiedAt?: string | null; results: Array<{ candidacyId: string; votes: number; isWinner: boolean }>;
  /** How the state decided an exact tie. Required for one, and used for nothing else. */
  tieNote?: string | null;
}, context: EntryContext, expected?: LoadedRound[]): Promise<{ entryId: string; saved: number }> {
  const now = context.now ?? new Date();
  if (!Number.isInteger(input.round) || input.round < 1) throw new CertificationInputError('The round is a whole number, 1 or more');
  if (input.results.length < 2) throw new CertificationInputError('A final round has at least two candidates');
  if (input.results.some((result) => !Number.isSafeInteger(result.votes) || result.votes < 0)) throw new CertificationInputError('Votes are whole numbers, 0 or more');
  if (new Set(input.results.map((result) => result.candidacyId)).size !== input.results.length) throw new CertificationInputError('A candidate is entered twice');
  if (input.results.filter((result) => result.isWinner).length !== 1) throw new CertificationInputError('Mark exactly one winner');
  const sourceUrl = httpUrl(input.sourceUrl);
  const [contest] = await loadContests(db, { id: input.contestId });
  if (!contest) throw new CertificationInputError('No such race');
  const race = labelOf(contest);
  if (expected && roundsKey(expected) !== roundsKey(contest.rankedChoiceRounds.map((row) => ({ ...row, votes: Number(row.votes) })))) {
    throw new CertificationInputError(`${race}: the final round changed since this page loaded. Reload the page and check it again`);
  }
  const onBallot = new Set(contest.candidacies.map((candidacy) => candidacy.id));
  if (input.results.some((result) => !onBallot.has(result.candidacyId))) throw new CertificationInputError('A candidate is not on this race’s ballot');

  const runoff = !RANKED_CHOICE_STATES.has(contest.stateCode!);
  let effectiveAt: Date | null = null;
  if (runoff) {
    const advanced = new Set(contest.raceCalls.filter((call) => call.kind === 'ADVANCED').map((call) => call.candidacyId));
    if (advanced.size === 0) throw new CertificationInputError(`${race} did not go to a runoff`);
    if (input.results.some((result) => !advanced.has(result.candidacyId))) throw new CertificationInputError('Only the candidates who advanced are in the runoff');
    if (!input.certifiedAt) throw new CertificationInputError('Enter the date the state certified the runoff');
    ({ effectiveAt } = readInput({ state: contest.stateCode!, type: 'CERTIFIED', effectiveAt: input.certifiedAt, sourceUrl }, now));
    const standing = currentEvent(contest.certificationEvents);
    if (standing && effectiveAt < standing.effectiveAt) throw new CertificationInputError(`The runoff’s date is before this race’s last entry (${dateLabel.format(standing.effectiveAt)})`);
    if (effectiveAt <= contest.electionEvent.electionDate) throw new CertificationInputError('The date is before the election');
  }
  // The winner is marked apart from the votes, so a wrong click must not publish the loser.
  const winner = input.results.find((result) => result.isWinner)!;
  if (input.results.some((result) => result.votes > winner.votes)) throw new CertificationInputError('The candidate marked as the winner has fewer votes than another. Check the votes and the winner');
  const tied = input.results.some((result) => result !== winner && result.votes === winner.votes);
  const notes = tied ? input.tieNote?.trim() || null : null;
  if (tied && !notes) throw new CertificationInputError('The top candidates are tied. Say how the state decided the winner');
  const snapshotId = contest.currentSnapshot?.id ?? null;
  if (runoff && (!snapshotId || !totals(contest))) throw new CertificationInputError(`${race}: no count is stored for this race yet`);
  const record = certificationRecord(contest.currentSnapshot?.rawArtifact?.metadata);
  const entryId = await commit(db, context, {
    mode: 'certification', action: 'FINAL_ROUND', state: contest.stateCode!, by: context.by, type: runoff ? 'CERTIFIED' : null,
    effectiveAt: effectiveAt?.toISOString() ?? null, sourceUrl, notes, races: [race],
    finalRound: {
      contestId: contest.id,
      before: contest.rankedChoiceRounds.map((row) => ({ ...row, votes: Number(row.votes) })),
      after: input.results.map((result) => ({ ...result, round: input.round, sourceUrl })),
    },
  }, [{
    contestId: contest.id, race, expectedSnapshotId: snapshotId,
    event: effectiveAt && { type: 'CERTIFIED', certification: 'CERTIFIED', effectiveAt, notes },
    snapshot: effectiveAt && {
      baseId: snapshotId!, certification: 'CERTIFIED', counts: null,
      record: { countsFrom: record?.countsFrom ?? 'AS_COUNTED', replacedSnapshotId: snapshotId!, lastUnofficial: lastUnofficial(contest) },
    },
  }]);
  return { entryId, saved: input.results.length };
}

const entryRuns = (db: PrismaClient, sourceId: string, state: string) => db.ingestionRun.findMany({
  where: { sourceId, parserVersion: PARSER_VERSION, metadata: { path: ['state'], equals: state } },
  orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
  select: { id: true, startedAt: true, createdAt: true, metadata: true },
});
const entryMetadata = (run: { metadata: Prisma.JsonValue }) => run.metadata as unknown as EntryMetadata;

/** Races of an entry that a later undo took back. */
function undoneRaces(runs: Array<{ metadata: Prisma.JsonValue }>, entryId: string): Set<string> {
  return new Set(runs.map(entryMetadata).filter((metadata) => metadata.undoes === entryId).flatMap((metadata) => metadata.races));
}

/**
 * Takes an entry back, for all its races or one, by appending. Each race returns to what it showed before the entry;
 * if the results feed has published since (after a recount started), its newer count stays. Only a race's latest
 * entry can be undone, so entries come off in the order they went on.
 */
export async function undoEntry(db: PrismaClient, input: { state: string; entryId: string; race?: string | null; notes?: string | null }, context: EntryContext): Promise<{ entryId: string; races: string[] }> {
  const state = stateCode(input.state);
  const runs = await entryRuns(db, await civicSourceId(db), state);
  const run = runs.find((item) => item.id === input.entryId);
  if (!run || entryMetadata(run).action === 'UNDO') throw new CertificationInputError('No such entry to undo');
  const entry = entryMetadata(run);
  const undone = undoneRaces(runs, run.id);
  const wanted = input.race?.trim().toUpperCase();
  if (wanted && !entry.races.includes(wanted)) throw new CertificationInputError(`That entry does not cover ${wanted}`);
  const races = entry.races.filter((race) => !undone.has(race) && (!wanted || race === wanted));
  if (races.length === 0) throw new CertificationInputError('That entry is already undone');

  // Entries newer than this one that still stand, for the same races.
  const blocked = runs.slice(0, runs.indexOf(run)).filter((item) => entryMetadata(item).action !== 'UNDO')
    .flatMap((item) => entryMetadata(item).races.filter((race) => races.includes(race) && !undoneRaces(runs, item.id).has(race)));
  if (blocked.length > 0) throw new CertificationInputError(`${[...new Set(blocked)].join(', ')}: undo the later entry first`);

  const contests = (await loadContests(db, { stateCode: state })).filter((contest) => races.includes(labelOf(contest)));
  const published = new Map((await db.resultSnapshot.findMany({
    where: { ingestionRunId: run.id }, select: { id: true, contestId: true, rawArtifact: { select: { metadata: true } } },
  })).map((snapshot) => [snapshot.contestId, snapshot]));
  const writes = contests.map((contest): RaceWrite => {
    const mine = published.get(contest.id);
    const current = contest.currentSnapshot?.id ?? null;
    const before = currentEvent(standingEvents(contest.certificationEvents).filter((event) => event.ingestionRunId !== run.id));
    const certification = before?.certification ?? 'UNOFFICIAL';
    const replaced = certificationRecord(mine?.rawArtifact?.metadata)?.replacedSnapshotId;
    // Back to the numbers the entry replaced; a newer feed count stays unless the race returns to a certified one.
    const baseId = replaced && (current === mine?.id || certification === 'CERTIFIED') ? replaced : current;
    const currentRecord = certificationRecord(contest.currentSnapshot?.rawArtifact?.metadata);
    return {
      contestId: contest.id, race: labelOf(contest), expectedSnapshotId: current,
      event: contest.certificationEvents.some((event) => event.ingestionRunId === run.id)
        ? { type: 'UNOFFICIAL_RESULTS_PUBLISHED', certification, effectiveAt: context.now ?? new Date(), notes: input.notes?.trim() || 'Entry undone' } : null,
      snapshot: mine && baseId ? {
        baseId, certification, counts: null,
        record: { countsFrom: currentRecord?.countsFrom ?? 'AS_COUNTED', replacedSnapshotId: current!, lastUnofficial: lastUnofficial(contest) },
      } : null,
    };
  });
  // The numbers going back on the site say where they came from, which is the replaced snapshot's own record.
  const bases = new Map((await db.resultSnapshot.findMany({
    where: { id: { in: writes.flatMap((write) => (write.snapshot ? [write.snapshot.baseId] : [])) } }, select: { id: true, rawArtifact: { select: { metadata: true } } },
  })).map((snapshot) => [snapshot.id, certificationRecord(snapshot.rawArtifact?.metadata)]));
  for (const write of writes) if (write.snapshot) write.snapshot.record.countsFrom = bases.get(write.snapshot.baseId)?.countsFrom ?? 'AS_COUNTED';

  const entryId = await commit(db, context, {
    mode: 'certification', action: 'UNDO', state, by: context.by, type: entry.type, effectiveAt: null, sourceUrl: entry.sourceUrl, notes: input.notes?.trim() || null,
    races: writes.map((write) => write.race), undoes: run.id,
    ...(entry.finalRound ? { finalRound: { contestId: entry.finalRound.contestId, before: entry.finalRound.after, after: entry.finalRound.before } } : {}),
  }, writes);
  return { entryId, races: writes.map((write) => write.race) };
}

export interface EntryRow {
  entryId: string;
  enteredAt: string;
  by: string;
  action: EntryMetadata['action'];
  type: string | null;
  effectiveAt: string | null;
  sourceUrl: string;
  notes: string | null;
  races: string[];
  undone: string[];
}

/** Every entry made for a state, newest first, undos included. */
export async function entryHistory(db: PrismaClient, state: string): Promise<EntryRow[]> {
  const runs = await entryRuns(db, await civicSourceId(db), stateCode(state));
  return runs.map((run) => {
    const { action, type, effectiveAt, sourceUrl, notes, races, by } = entryMetadata(run);
    return { entryId: run.id, enteredAt: (run.startedAt ?? run.createdAt).toISOString(), by, action, type, effectiveAt, sourceUrl, notes, races, undone: [...undoneRaces(runs, run.id)] };
  });
}
