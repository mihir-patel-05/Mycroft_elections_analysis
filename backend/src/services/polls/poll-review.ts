/**
 * Admin review of polls the sync could not publish on its own: no race match,
 * a tie between races, or a likely primary. Accepting publishes a poll under
 * a race code (the admin may correct it); rejecting hides it. Either way the
 * decision is stamped with reviewed_at, and later syncs leave it alone.
 *
 * A decision is made once: accepting or rejecting a poll that no longer waits for review is refused, so two
 * admins never overwrite each other unseen. To change one, the caller names the status it replaces.
 */
import type { Prisma, PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { ballotRaces, raceLabel } from '../../utils/races.js';
import { RACE_CODE } from './poll-read.js';
import { isSubjectPollType, SUBJECT_POLL_TYPES } from './votehub-client.js';

export class PollNotFoundError extends Error {
  constructor() {
    super('Poll not found');
    this.name = 'PollNotFoundError';
  }
}

export class PollReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PollReviewError';
  }
}

/** The poll is not in the state the caller thinks it is: another admin, or a sync, got there first. */
export class PollDecidedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PollDecidedError';
  }
}

export type PollDecision = 'NEEDS_REVIEW' | 'PUBLISHED' | 'REJECTED';

/** Every race on the 2026 ballot; a poll filed under any other code would be on no page. */
const RACES = new Set((ballotRaces(2026) ?? []).map(raceLabel));

/** Office, state, and district from a race code; null for a malformed one. */
export function parseRaceCode(code: string): { office: 'SENATE' | 'HOUSE'; state: string; district: string | null } | null {
  if (!RACE_CODE.test(code)) return null;
  const [state, seat] = code.split('-');
  return seat === 'SEN' ? { office: 'SENATE', state, district: null } : { office: 'HOUSE', state, district: seat };
}

const reviewSelect = {
  id: true,
  source: true,
  externalId: true,
  status: true,
  reviewReason: true,
  raceCode: true,
  office: true,
  state: true,
  district: true,
  pollType: true,
  subject: true,
  pollster: true,
  sponsors: true,
  startDate: true,
  endDate: true,
  sampleSize: true,
  population: true,
  isInternal: true,
  url: true,
  firstSeenAt: true,
  reviewedAt: true,
  reviewedBy: true,
  answers: { orderBy: { sortOrder: 'asc' as const }, select: { choice: true, pct: true, party: true, candidateFecId: true } },
};

type ReviewRow = Awaited<ReturnType<typeof findReviewRow>>;
const findReviewRow = (db: PollsPrismaClient, id: string) => db.poll.findUnique({ where: { id }, select: reviewSelect });

function view(row: NonNullable<ReviewRow>) {
  return {
    ...row,
    startDate: row.startDate?.toISOString().slice(0, 10) ?? null,
    endDate: row.endDate.toISOString().slice(0, 10),
    answers: row.answers.map((answer) => ({ ...answer, pct: answer.pct.toNumber() })),
  };
}

/** `source` narrows the queue to one source (tests use their own). */
export async function listReviewQueue(db: PollsPrismaClient, options: { limit: number; reason?: string; source?: string }) {
  const queued = { status: 'NEEDS_REVIEW' as const, ...(options.source ? { source: options.source } : {}) };
  const where = { ...queued, ...(options.reason ? { reviewReason: options.reason } : {}) };
  const [rows, total, byReason] = await Promise.all([
    db.poll.findMany({ where, orderBy: [{ endDate: 'desc' }, { firstSeenAt: 'desc' }], take: options.limit, select: reviewSelect }),
    db.poll.count({ where }),
    db.poll.groupBy({ by: ['reviewReason'], where: queued, _count: { _all: true } }),
  ]);
  return {
    total,
    byReason: Object.fromEntries(byReason.map((group) => [group.reviewReason ?? 'unknown', group._count._all])),
    polls: rows.map(view),
  };
}

interface DecisionOptions {
  reviewer: string;
  now?: Date;
  /** The status this decision replaces. Without it the poll must still be waiting for review. */
  replaces?: PollDecision;
}

/** Writes the decision only if the poll is still as it was read. */
async function decide(db: PollsPrismaClient, row: NonNullable<ReviewRow>, options: DecisionOptions, data: Prisma.PollUpdateManyMutationInput, relink = false) {
  const expected = options.replaces ?? 'NEEDS_REVIEW';
  const by = row.reviewedBy ? ` by ${row.reviewedBy}` : '';
  if (row.status !== expected) {
    throw new PollDecidedError(`This poll is already ${row.status === 'NEEDS_REVIEW' ? 'back in review' : `${row.status.toLowerCase()}${by}`}. To change that, send "replaces": "${row.status}"`);
  }
  await db.$transaction(async (tx) => {
    const { count } = await tx.poll.updateMany({
      where: { id: row.id, status: expected, reviewedAt: row.reviewedAt },
      data: { ...data, reviewedAt: options.now ?? new Date(), reviewedBy: options.reviewer },
    });
    if (count === 0) throw new PollDecidedError('This poll was changed by someone else just now. Read it again');
    if (relink) await tx.pollAnswer.updateMany({ where: { pollId: row.id }, data: { candidateFecId: null } });
  });
  // The row keeps only the latest decision, so the one it replaces goes to the log.
  if (row.status !== 'NEEDS_REVIEW') console.log(`[polls] ${row.id}: was ${row.status}${row.raceCode ? ` in ${row.raceCode}` : ''}${by}, now ${data.status} by ${options.reviewer}`);
  return view((await findReviewRow(db, row.id))!);
}

export async function acceptPoll(db: PollsPrismaClient, id: string, options: DecisionOptions & { raceCode?: string }) {
  const row = await findReviewRow(db, id);
  if (!row) throw new PollNotFoundError();
  if (isSubjectPollType(row.pollType)) throw new PollReviewError('This poll is not of a race, so it cannot be filed under one');
  const code = options.raceCode ?? row.raceCode;
  if (!code) throw new PollReviewError('This poll has no race yet; send a raceCode such as PA-SEN or PA-07');
  const race = parseRaceCode(code);
  if (!race) throw new PollReviewError('raceCode must be a race code such as PA-SEN, PA-07, or AK-00');
  if (row.office && row.office !== race.office) throw new PollReviewError(`This is a ${row.office === 'SENATE' ? 'Senate' : 'House'} poll; ${code} is a ${race.office === 'SENATE' ? 'Senate' : 'House'} race`);
  if (!RACES.has(code)) throw new PollReviewError(`${code} is not a race on the 2026 ballot`);
  // Candidate links were made for the matched race; under another race they no longer hold.
  return decide(db, row, options, { status: 'PUBLISHED', reviewReason: null, raceCode: code, ...race }, code !== row.raceCode);
}

export async function rejectPoll(db: PollsPrismaClient, id: string, options: DecisionOptions) {
  const row = await findReviewRow(db, id);
  if (!row) throw new PollNotFoundError();
  return decide(db, row, options, { status: 'REJECTED' });
}

/** Recent sync runs and how many race polls are in each state, for the admin dashboard. Polls without a race are counted apart. */
export async function pollsStatus(db: PollsPrismaClient) {
  const withoutRace = { in: [...SUBJECT_POLL_TYPES] };
  const [runs, byStatus, byType] = await Promise.all([
    db.pollSyncRun.findMany({
      orderBy: { startedAt: 'desc' },
      take: 10,
      select: { id: true, source: true, status: true, startedAt: true, completedAt: true, fetched: true, inserted: true, updated: true, needsReview: true, skipped: true, errorSummary: true },
    }),
    db.poll.groupBy({ by: ['status'], where: { NOT: { pollType: withoutRace } }, _count: { _all: true } }),
    db.poll.groupBy({ by: ['pollType'], where: { pollType: withoutRace, status: 'PUBLISHED' }, _count: { _all: true } }),
  ]);
  return {
    runs,
    polls: Object.fromEntries(byStatus.map((group) => [group.status, group._count._all])),
    pollsWithoutRace: Object.fromEntries(byType.map((group) => [group.pollType, group._count._all])),
  };
}
