/**
 * Loads VoteHub polls into the polls database: Senate and House races, and the
 * polls with a subject and no race (approval, favorability, the generic ballot
 * and presidential primaries).
 *
 * Each run fetches every poll of each type, matches the race polls to a race
 * (race-match.ts), and upserts each on (source, external_id). A row is rewritten
 * only when its content hash changes; otherwise only last_seen_at moves, so a
 * re-run is cheap.
 *
 * - A poll without a race skips the matcher and the review queue: it is
 *   published with no race code or office, so no race read ever finds it. Only a
 *   state's presidential primary has a state.
 * - A poll under a new ID that is otherwise one we hold (same race, or same type
 *   and subject; same end date, sample size and shares, give or take rounding)
 *   updates that row and takes the new ID. VoteHub's move to polling.votehub.com changed its database, so
 *   this keeps the move from listing a poll twice or undoing an admin's decision.
 * - An admin's accept or reject (reviewed_at) is never overridden by a sync.
 * - A poll that disappears from VoteHub (retracted, or found to be fake) is
 *   rejected with review_reason "removed_from_source", but only when few of its
 *   type are missing, so a response cut short can't hide them. Above that limit
 *   they stay and an alert goes out. It is restored if it comes back.
 * - A type that comes back empty counts as failed: VoteHub answers a type name
 *   it doesn't know with an empty list.
 * - One failing poll type is recorded and the run moves on (PARTIAL).
 */
import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { safeErrorText } from '../../utils/safe-error.js';
import { reportAlert } from '../monitoring/sentry.js';
import { indexCandidates, matchRace, type MatchedAnswer, type RaceCandidate, type RaceMatch } from './race-match.js';
import {
  isRacePoll,
  isSubjectPollType,
  parseVoteHubPoll,
  RACE_POLL_TYPES,
  SUBJECT_POLL_TYPES,
  VOTEHUB_PARSER_VERSION,
  VOTEHUB_SOURCE,
  type ParsedPoll,
  type VoteHubClient,
} from './votehub-client.js';

/** Polls that ended before this are from an earlier cycle. */
export const CYCLE_START = '2025-01-01';
const FUTURE_SLACK_MS = 2 * 24 * 60 * 60 * 1000;
const SKIP_EXAMPLES = 20;
export const ALL_POLL_TYPES: readonly string[] = [...RACE_POLL_TYPES, ...SUBJECT_POLL_TYPES];
export const REMOVED_FROM_SOURCE = 'removed_from_source';

export interface PollTypeStats {
  pollType: string;
  url: string;
  fetched: number;
  error?: string;
}

export interface PollSyncStats {
  runId: string;
  status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED';
  pollTypes: PollTypeStats[];
  fetched: number;
  inserted: number;
  updated: number;
  unchanged: number;
  needsReview: number;
  skipped: number;
  removed: number;
  requests: number;
}

export interface PollSyncOptions {
  /** Tests use their own source so they never touch real rows. */
  source?: string;
  /** Defaults to every type we store. */
  pollTypes?: readonly string[];
  now?: Date;
  log?: (message: string) => void;
}

type Existing = { id: string; externalId: string; contentHash: string; reviewedAt: Date | null; status: string; raceCode: string | null };

/** Where a poll is filed: its race, or nothing but (for a state's presidential primary) a state. */
type Placement = Omit<RaceMatch, 'office'> & { office: RaceMatch['office'] | null };

function place(poll: ParsedPoll, races: ReturnType<typeof indexCandidates>): Placement {
  if (isRacePoll(poll)) return matchRace(poll, races);
  return {
    raceCode: null, office: null, state: poll.stateHint, district: null, status: 'PUBLISHED', reviewReason: null,
    answers: poll.answers.map((answer) => ({ ...answer, candidateFecId: null })),
  };
}

function hashOf(poll: ParsedPoll, match: Placement): string {
  return createHash('sha256').update(JSON.stringify({ v: VOTEHUB_PARSER_VERSION, poll, match })).digest('hex');
}

function day(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

/** The most one candidate's share may differ between two copies of a poll: the new VoteHub rounds some to whole numbers. */
const ROUNDING_POINTS = 0.5;

interface Content {
  shares: number[];
  /** Share by who or what was asked about: the FEC ID in a race, the answer's own words in a poll without one. */
  named: Map<string, number>;
}

type ContentAnswer = Pick<MatchedAnswer, 'choice' | 'pct' | 'candidateFecId'>;

function contentOf(pollType: string, answers: ContentAnswer[]): Content {
  const nameOf = (answer: ContentAnswer) => (isSubjectPollType(pollType) ? answer.choice.trim().toLowerCase() : answer.candidateFecId);
  return {
    shares: answers.map((answer) => answer.pct).sort((a, b) => b - a),
    named: new Map(answers.flatMap((answer) => {
      const name = nameOf(answer);
      return name ? [[name, answer.pct] as const] : [];
    })),
  };
}

/** Where to look for the same poll under another ID. Null when there is too little to be sure. */
function contentKey(poll: { pollType: string; subject: string | null; raceCode: string | null; endDate: string; sampleSize: number | null }): string | null {
  const about = isSubjectPollType(poll.pollType) ? poll.subject && `${poll.pollType}:${poll.subject}` : poll.raceCode;
  return about && poll.sampleSize !== null ? [about, poll.endDate, poll.sampleSize].join('|') : null;
}

/**
 * The same shares, or the same candidates with shares a rounding apart. One survey often asks about
 * several pairs of candidates; those are different polls, so a different candidate never matches.
 * Without a race, every answer has to be there under the same name, a rounding apart at most.
 */
function sameContent(pollType: string, a: Content, b: Content): boolean {
  const sameNames = a.named.size === b.named.size && [...a.named.keys()].every((name) => b.named.has(name));
  const closeShares = () => a.named.size >= 2 && [...a.named].every(([name, share]) => Math.abs(share - b.named.get(name)!) <= ROUNDING_POINTS);
  if (isSubjectPollType(pollType)) return sameNames && closeShares();
  if (!sameNames && a.named.size > 0 && b.named.size > 0) return false;
  if (a.shares.length === b.shares.length && a.shares.every((share, index) => share === b.shares[index])) return true;
  return sameNames && closeShares();
}

type StoredContent = { row: Existing; pollster: string; content: Content };

/** Stored polls that this run's response doesn't name by ID, grouped by `contentKey`. */
async function storedByContent(db: PollsPrismaClient, source: string, seenIds: Set<string>, endDates: string[]): Promise<Map<string, StoredContent[]>> {
  const byContent = new Map<string, StoredContent[]>();
  if (endDates.length === 0) return byContent;
  const rows = await db.poll.findMany({
    where: { source, endDate: { in: [...new Set(endDates)].map(day) } },
    select: { id: true, externalId: true, contentHash: true, reviewedAt: true, status: true, raceCode: true, pollType: true, subject: true, pollster: true, endDate: true, sampleSize: true, answers: { select: { choice: true, pct: true, candidateFecId: true } } },
  });
  for (const row of rows) {
    if (seenIds.has(row.externalId)) continue;
    const key = contentKey({ ...row, endDate: row.endDate.toISOString().slice(0, 10) });
    if (!key) continue;
    const content = contentOf(row.pollType, row.answers.map((answer) => ({ ...answer, pct: answer.pct.toNumber() })));
    byContent.set(key, [...(byContent.get(key) ?? []), { row, pollster: row.pollster, content }]);
  }
  return byContent;
}

export async function syncPolls(
  db: PollsPrismaClient,
  client: VoteHubClient,
  candidates: RaceCandidate[],
  options: PollSyncOptions = {},
): Promise<PollSyncStats> {
  const { source = VOTEHUB_SOURCE, pollTypes = ALL_POLL_TYPES, now = new Date(), log = console.log } = options;
  const run = await db.pollSyncRun.create({ data: { source, status: 'RUNNING', parserVersion: VOTEHUB_PARSER_VERSION, startedAt: now } });
  const races = indexCandidates(candidates);
  const latestEnd = new Date(now.getTime() + FUTURE_SLACK_MS).toISOString().slice(0, 10);

  const typeStats: PollTypeStats[] = [];
  const parsed = new Map<string, ParsedPoll>();
  const rawRecords = new Map<string, unknown>();
  const skipped: string[] = [];
  let skippedCount = 0;
  const skip = (reason: string) => {
    skippedCount++;
    if (skipped.length < SKIP_EXAMPLES) skipped.push(reason);
  };

  for (const pollType of pollTypes) {
    const stats: PollTypeStats = { pollType, url: client.pollsUrl(pollType), fetched: 0 };
    try {
      const records = await client.getPolls(pollType);
      if (records.length === 0) throw new Error('VoteHub returned no polls; has the type been renamed?');
      stats.fetched = records.length;
      for (const record of records) {
        const result = parseVoteHubPoll(record, pollType);
        if (!result.ok) skip(result.reason);
        else if (result.poll.endDate < CYCLE_START) skip(`ended ${result.poll.endDate}, before 2025`);
        else if (result.poll.endDate > latestEnd) skip(`ends in the future (${result.poll.endDate})`);
        else {
          parsed.set(result.poll.externalId, result.poll);
          rawRecords.set(result.poll.externalId, record);
        }
      }
      log(`  ${pollType}: ${records.length} fetched`);
    } catch (error) {
      // The message quotes the address asked, which comes from a setting. It is logged and stored.
      stats.error = safeErrorText(error);
      log(`  ${pollType}: failed, ${stats.error}`);
    }
    typeStats.push(stats);
  }

  const polls = [...parsed.values()];
  const existingRows = polls.length === 0 ? [] : await db.poll.findMany({
    where: { source, externalId: { in: polls.map((poll) => poll.externalId) } },
    select: { id: true, externalId: true, contentHash: true, reviewedAt: true, status: true, raceCode: true },
  });
  const existing = new Map<string, Existing>(existingRows.map((row) => [row.externalId, row]));
  const unknown = polls.filter((poll) => !existing.has(poll.externalId));
  const byContent = await storedByContent(db, source, new Set(parsed.keys()), unknown.map((poll) => poll.endDate));

  let inserted = 0;
  let updated = 0;
  let needsReview = 0;
  const unchangedIds: string[] = [];
  for (const poll of polls) {
    const match = place(poll, races);
    const contentHash = hashOf(poll, match);
    let row = existing.get(poll.externalId);
    if (!row) {
      const key = contentKey({ ...poll, raceCode: match.raceCode });
      const stored = (key && byContent.get(key)) || [];
      const content = contentOf(poll.pollType, match.answers);
      const same = (candidate: StoredContent) => sameContent(poll.pollType, content, candidate.content);
      // National polls often share a date, a sample size and shares, so the same pollster's copy comes first.
      const own = stored.findIndex((candidate) => candidate.pollster === poll.pollster && same(candidate));
      const index = own >= 0 ? own : stored.findIndex(same);
      // One stored poll stands for one record.
      if (index >= 0) [{ row }] = stored.splice(index, 1);
    }
    // A removed poll that comes back is rewritten even though its content is the same.
    if (row && row.contentHash === contentHash && !(row.status === 'REJECTED' && !row.reviewedAt)) {
      unchangedIds.push(row.id);
      continue;
    }
    // An admin's decision stands: keep their race and status, and link answers only if the matcher agrees on the race.
    const reviewed = row?.reviewedAt ? row : null;
    const sameRace = !reviewed || reviewed.raceCode === match.raceCode;
    const decision = reviewed
      ? {}
      : { raceCode: match.raceCode, office: match.office, state: match.state, district: match.district, status: match.status, reviewReason: match.reviewReason };
    const fields = {
      externalId: poll.externalId,
      pollType: poll.pollType,
      subject: poll.subject,
      pollster: poll.pollster,
      sponsors: poll.sponsors,
      startDate: poll.startDate ? day(poll.startDate) : null,
      endDate: day(poll.endDate),
      sampleSize: poll.sampleSize,
      population: poll.population,
      isInternal: poll.isInternal,
      partisan: poll.partisan,
      url: poll.url,
      raw: (rawRecords.get(poll.externalId) ?? {}) as Prisma.InputJsonValue,
      contentHash,
      lastSeenAt: now,
      lastSyncRunId: run.id,
    };
    const answers = match.answers.map((answer, index) => ({
      choice: answer.choice,
      pct: new Prisma.Decimal(answer.pct),
      party: sameRace ? answer.party : poll.answers[index].party,
      candidateFecId: sameRace ? answer.candidateFecId : null,
      sortOrder: index,
    }));
    if (!reviewed && match.status === 'NEEDS_REVIEW' && row?.status !== 'NEEDS_REVIEW') needsReview++;

    if (row) {
      await db.$transaction([
        db.pollAnswer.deleteMany({ where: { pollId: row.id } }),
        db.poll.update({ where: { id: row.id }, data: { ...fields, ...decision, answers: { create: answers } } }),
      ]);
      updated++;
    } else {
      await db.poll.create({
        data: {
          source,
          ...fields,
          raceCode: match.raceCode,
          office: match.office,
          state: match.state,
          district: match.district,
          status: match.status,
          reviewReason: match.reviewReason,
          firstSeenAt: now,
          answers: { create: answers },
        },
      });
      inserted++;
    }
  }
  if (unchangedIds.length > 0) await db.poll.updateMany({ where: { id: { in: unchangedIds } }, data: { lastSeenAt: now, lastSyncRunId: run.id } });

  const { removed, kept } = await rejectRemoved(db, source, typeStats, parsed, now, log);
  const failedTypes = typeStats.filter((stats) => stats.error);
  const status: PollSyncStats['status'] = failedTypes.length === typeStats.length ? 'FAILED' : failedTypes.length > 0 ? 'PARTIAL' : 'SUCCEEDED';
  const errors = [...failedTypes.map((stats) => `${stats.pollType}: ${stats.error}`), ...kept];
  await db.pollSyncRun.update({
    where: { id: run.id },
    data: {
      status,
      completedAt: new Date(),
      requestCount: client.requestCount,
      fetched: typeStats.reduce((total, stats) => total + stats.fetched, 0),
      inserted,
      updated,
      unchanged: unchangedIds.length,
      needsReview,
      skipped: skippedCount,
      errorSummary: errors.length ? errors.join('; ').slice(0, 2000) : null,
      metadata: { pollTypes: typeStats, skippedExamples: skipped, removed } as unknown as Prisma.InputJsonValue,
    },
  });
  return {
    runId: run.id,
    status,
    pollTypes: typeStats,
    fetched: typeStats.reduce((total, stats) => total + stats.fetched, 0),
    inserted,
    updated,
    unchanged: unchangedIds.length,
    needsReview,
    skipped: skippedCount,
    removed,
    requests: client.requestCount,
  };
}

/** The most polls of one type that one run may hide: this share, or this many when the type has few. */
const MAX_REMOVED_SHARE = 0.1;
const MAX_REMOVED_FEW = 5;
/** What was already alerted on: polls VoteHub dropped for good stay missing in every run. */
const alerted = new Set<string>();

/** Reject unreviewed polls of a fully fetched type that this run no longer saw. `kept` names the types with too many missing. */
async function rejectRemoved(
  db: PollsPrismaClient,
  source: string,
  typeStats: PollTypeStats[],
  seen: Map<string, ParsedPoll>,
  now: Date,
  log: (message: string) => void,
): Promise<{ removed: number; kept: string[] }> {
  let removed = 0;
  const kept: string[] = [];
  for (const stats of typeStats) {
    if (stats.error) continue;
    const where = { source, pollType: stats.pollType, reviewedAt: null, lastSeenAt: { lt: now }, status: { not: 'REJECTED' as const } };
    const missing = await db.poll.count({ where });
    if (missing === 0) continue;
    const before = await db.poll.count({ where: { source, pollType: stats.pollType, status: { not: 'REJECTED' } } });
    const seenNow = [...seen.values()].filter((poll) => poll.pollType === stats.pollType).length;
    if (seenNow < before / 2 || missing > Math.max(MAX_REMOVED_FEW, before * MAX_REMOVED_SHARE)) {
      kept.push(`${stats.pollType}: ${missing} of ${before} stored polls are missing from the source; kept them`);
      log(`  ${kept.at(-1)}`);
      continue;
    }
    removed += (await db.poll.updateMany({ where, data: { status: 'REJECTED', reviewReason: REMOVED_FROM_SOURCE } })).count;
  }
  if (removed > 0) log(`  ${removed} polls no longer on VoteHub were hidden`);
  const news = kept.filter((item) => !alerted.has(item));
  for (const item of news) alerted.add(item);
  if (news.length > 0) reportAlert('polls-missing-from-source', 'VoteHub no longer returns many of the polls we show. They were kept; check whether it retracted them', { types: news.join('; ') });
  return { removed, kept };
}
