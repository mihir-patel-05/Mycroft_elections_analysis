/** The 2028 presidential field: the admin's list, plus people the national primary polls keep asking about. */
import { Prisma, type PresidentialCandidate, type PrismaClient } from '@prisma/client';
import type { PollsPrismaClient } from '../../config/polls-database.js';
import { newYorkDay } from '../../services/signal-archive/archive.js';
import { VOTEHUB_ATTRIBUTION, VOTEHUB_HOMEPAGE_URL } from '../../services/polls/votehub-client.js';
import { envelope, type SourceNote } from '../../utils/v1-http.js';
import { FIELD_CYCLE, type AdminCandidate, type CreateInput, type FieldCandidate, type FieldData, type UpdateInput } from './contracts.js';
import { compareByLastName, slugOf } from './names.js';
import { MIN_POLLS, POLL_SUBJECTS, POLL_WINDOW_DAYS, polledPeople, type MajorParty, type PrimaryPoll } from './polled.js';

export class FieldNotFoundError extends Error {
  constructor() {
    super('This person is not on the list. Someone may have removed them.');
  }
}
/** The change clashes with someone already on the list. */
export class FieldConflictError extends Error {}
/** The change is missing something it needs. */
export class FieldInputError extends Error {}

const isoDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const dbDay = (day: string | null) => (day === null ? null : new Date(`${day}T00:00:00Z`));

/* ------------------------------------------- public ------------------------------------------- */

interface PolledRead { polls: PrimaryPoll[]; newest: string | null }

/** National primary polls that ended in the last 90 days. Null when the polls database is off or can't be read. */
async function readPrimaryPolls(db: PollsPrismaClient | null, now: Date): Promise<PolledRead | null> {
  if (!db) return null;
  const today = dbDay(newYorkDay(now))!;
  const since = new Date(today.getTime() - POLL_WINDOW_DAYS * 86_400_000);
  try {
    const rows = await db.poll.findMany({
      where: { pollType: 'presidential-primary', subject: { in: Object.values(POLL_SUBJECTS) }, state: null, status: 'PUBLISHED', endDate: { gte: since, lte: today } },
      select: { subject: true, endDate: true, answers: { select: { choice: true } } },
      orderBy: { endDate: 'desc' },
    });
    return {
      polls: rows.map((row) => ({ party: row.subject === POLL_SUBJECTS.D ? 'D' : 'R', choices: row.answers.map((answer) => answer.choice) })),
      newest: isoDay(rows[0]?.endDate ?? null),
    };
  } catch (error) {
    console.error('[field] Primary polls could not be read:', error instanceof Error ? error.message : error);
    return null;
  }
}

export async function fieldAnswer(db: PrismaClient, pollsDb: PollsPrismaClient | null, now = new Date()) {
  const [rows, polled] = await Promise.all([
    db.presidentialCandidate.findMany({ where: { cycle: FIELD_CYCLE } }),
    readPrimaryPolls(pollsDb, now),
  ]);
  const listed = rows.flatMap((row): FieldCandidate[] => (row.status === 'DECLINED' ? [] : [{
    key: row.key,
    name: row.name,
    party: row.party,
    status: row.status.toLowerCase() as Exclude<FieldCandidate['status'], 'polled'>,
    statusDate: isoDay(row.statusDate),
    homeState: row.homeState,
    sourceUrl: row.sourceUrl,
  }]));
  // A renamed person keeps their first key, so polls that still use the old name match them too.
  const onlyPolled = polledPeople(polled?.polls ?? [], rows.flatMap((row) => [row.name, row.key]))
    .map((person): FieldCandidate => ({ ...person, status: 'polled', statusDate: null, homeState: null, sourceUrl: null }));
  const countFor = (party: MajorParty) => (polled ? polled.polls.filter((poll) => poll.party === party).length : null);
  const polledFrom = { D: countFor('D'), R: countFor('R') };

  const updatedAt = rows.reduce<Date | null>((newest, row) => (newest && newest >= row.updatedAt ? newest : row.updatedAt), null);
  const sources: SourceNote[] = [{
    name: 'Mycroft\'s list', url: null, asOf: updatedAt?.toISOString() ?? null,
    note: 'Kept by hand from announcements and filings. Each person links to theirs.',
  }];
  if (polled?.polls.length) {
    sources.push({ name: 'VoteHub', url: VOTEHUB_HOMEPAGE_URL, asOf: polled.newest, note: `${VOTEHUB_ATTRIBUTION}. National primary polls that ended in the last ${POLL_WINDOW_DAYS} days.` });
  }
  const limitations: string[] = [];
  if (!polled) limitations.push('Polls could not be read, so people who are only in polls are missing.');
  else {
    for (const [party, word] of [['D', 'Democratic'], ['R', 'Republican']] as const) {
      if (polledFrom[party]! < MIN_POLLS) limitations.push(`Fewer than ${MIN_POLLS} recent national ${word} primary polls, so nobody is added from them.`);
    }
  }
  const data: FieldData = {
    cycle: FIELD_CYCLE,
    candidates: [...listed, ...onlyPolled].sort((a, b) => compareByLastName(a.name, b.name) || a.key.localeCompare(b.key, 'en')),
    polledFrom,
  };
  return envelope(data, { sources, limitations }, now);
}

/* -------------------------------------------- admin -------------------------------------------- */

const adminView = (row: PresidentialCandidate): AdminCandidate => ({
  ...row,
  statusDate: isoDay(row.statusDate),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export async function listCandidates(db: PrismaClient, cycle: number): Promise<AdminCandidate[]> {
  const rows = await db.presidentialCandidate.findMany({ where: { cycle } });
  return rows.map(adminView).sort((a, b) => compareByLastName(a.name, b.name));
}

type Tx = Prisma.TransactionClient;

/** Runs one change at a time, so two admins can't both add the same person or name two nominees. */
const oneAtATime = <T>(db: PrismaClient, work: (tx: Tx) => Promise<T>) => db.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('presidential_candidates'))`;
  return work(tx);
});

/** One nominee per major party. "O" is every other party together, and each may have its own nominee. */
async function checkClashes(tx: Tx, next: Pick<PresidentialCandidate, 'cycle' | 'party' | 'status' | 'fecCandidateId'>, id?: string) {
  const others = { cycle: next.cycle, ...(id ? { id: { not: id } } : {}) };
  if (next.status === 'NOMINEE' && next.party !== 'O') {
    const nominee = await tx.presidentialCandidate.findFirst({ where: { ...others, party: next.party, status: 'NOMINEE' } });
    if (nominee) throw new FieldConflictError(`${nominee.name} is already this party's nominee. Change their status first.`);
  }
  if (next.fecCandidateId) {
    const same = await tx.presidentialCandidate.findFirst({ where: { ...others, fecCandidateId: next.fecCandidateId } });
    if (same) throw new FieldConflictError(`${same.name} is already on the list with this FEC ID.`);
  }
}

export async function addCandidate(db: PrismaClient, input: CreateInput, by: string): Promise<AdminCandidate> {
  const key = slugOf(input.name);
  return oneAtATime(db, async (tx) => {
    const existing = await tx.presidentialCandidate.findUnique({ where: { cycle_key: { cycle: input.cycle, key } } });
    if (existing) throw new FieldConflictError(`${existing.name} is already on the list. Edit that entry instead.`);
    const data = {
      cycle: input.cycle, key, name: input.name, party: input.party, status: input.status, sourceUrl: input.sourceUrl,
      statusDate: dbDay(input.statusDate ?? null), homeState: input.homeState ?? null, fecCandidateId: input.fecCandidateId ?? null,
      notes: input.notes ?? null, createdBy: by, updatedBy: by,
    };
    await checkClashes(tx, data);
    return adminView(await tx.presidentialCandidate.create({ data }));
  });
}

/**
 * Changes what is given and keeps the key, even when the name changes. The date and the link belong to the status, so
 * a new status needs its own link, and its date is unknown unless given.
 */
export async function updateCandidate(db: PrismaClient, id: string, input: UpdateInput, by: string): Promise<AdminCandidate> {
  return oneAtATime(db, async (tx) => {
    const row = await tx.presidentialCandidate.findUnique({ where: { id } });
    if (!row) throw new FieldNotFoundError();
    const newStatus = input.status !== undefined && input.status !== row.status;
    if (newStatus && input.sourceUrl === undefined) throw new FieldInputError('Source link: Give the link the new status comes from');
    if (input.name !== undefined && slugOf(input.name) !== row.key) {
      const taken = await tx.presidentialCandidate.findUnique({ where: { cycle_key: { cycle: row.cycle, key: slugOf(input.name) } } });
      if (taken) throw new FieldConflictError(`${taken.name} is already on the list under that name.`);
    }
    const { statusDate, ...rest } = input;
    const change = {
      ...rest,
      ...(statusDate !== undefined ? { statusDate: dbDay(statusDate) } : newStatus ? { statusDate: null } : {}),
      updatedBy: by,
    };
    await checkClashes(tx, {
      cycle: row.cycle,
      party: input.party ?? row.party,
      status: input.status ?? row.status,
      fecCandidateId: input.fecCandidateId === undefined ? row.fecCandidateId : input.fecCandidateId,
    }, id);
    return adminView(await tx.presidentialCandidate.update({ where: { id }, data: change }));
  });
}

export async function removeCandidate(db: PrismaClient, id: string): Promise<AdminCandidate> {
  return oneAtATime(db, async (tx) => {
    const row = await tx.presidentialCandidate.findUnique({ where: { id } });
    if (!row) throw new FieldNotFoundError();
    return adminView(await tx.presidentialCandidate.delete({ where: { id } }));
  });
}
