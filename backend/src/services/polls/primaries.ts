/**
 * Read model for GET /api/polls/primaries: the stored 2028 presidential primary polls, by party and place, as the
 * pollsters reported them. There is no average: a field of ten or more people needs its own rules, and none are set.
 */
import type { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { lastSeen } from './national.js';
import { PollsNotLoadedError } from './poll-read.js';
import { parsePrimarySubject, PRIMARY_POLL_TYPE, VOTEHUB_ATTRIBUTION, VOTEHUB_HOMEPAGE_URL, VOTEHUB_LICENSE_URL, type PollPopulationCode } from './votehub-client.js';

export const PRIMARY_CYCLE = 2028;
const LISTED_POLLS = 10;

export interface PrimaryPoll {
  id: string;
  pollster: string;
  /** YYYY-MM-DD */
  startDate: string | null;
  endDate: string;
  sampleSize: number | null;
  population: PollPopulationCode;
  partisan: string | null;
  url: string | null;
  /** As the pollster reported them, highest first. */
  answers: Array<{ choice: string; pct: number }>;
}

export interface PrimarySeries {
  party: 'D' | 'R';
  /** Null is national. */
  state: string | null;
  /** Every stored poll in the series, not only the ones listed. */
  total: number;
  /** The newest 10, newest first. */
  polls: PrimaryPoll[];
}

export interface PrimaryPolls {
  cycle: typeof PRIMARY_CYCLE;
  /** One per party and place that has polls: national first, then states by code; Democratic before Republican, by the alphabet. */
  series: PrimarySeries[];
  /** When a sync last got primary polls (ISO). */
  syncedAt: string | null;
  attribution: { text: string; url: string; licenseUrl: string };
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Throws `PollsNotLoadedError` before the first sync that has primary polls. `source` narrows it for tests. */
export async function getPrimaryPolls(db: PollsPrismaClient, options: { source?: string } = {}): Promise<PrimaryPolls> {
  const syncedAt = await lastSeen(db, [PRIMARY_POLL_TYPE], options.source);
  if (!syncedAt) throw new PollsNotLoadedError();
  const where = { pollType: PRIMARY_POLL_TYPE, subject: { startsWith: `${PRIMARY_CYCLE} ` }, status: 'PUBLISHED' as const, ...(options.source ? { source: options.source } : {}) };
  const subjects = await db.poll.groupBy({ by: ['subject'], where, _count: { _all: true } });

  const series = await Promise.all(subjects.map(async ({ subject, _count }): Promise<PrimarySeries | null> => {
    const about = parsePrimarySubject(subject);
    if (!about) return null;
    const rows = await db.poll.findMany({
      where: { ...where, subject },
      orderBy: [{ endDate: 'desc' }, { pollster: 'asc' }, { id: 'asc' }],
      take: LISTED_POLLS,
      select: {
        id: true, pollster: true, startDate: true, endDate: true, sampleSize: true, population: true, partisan: true, url: true,
        answers: { select: { choice: true, pct: true } },
      },
    });
    return {
      party: about.party,
      state: about.state,
      total: _count._all,
      polls: rows.map((row) => ({
        ...row,
        startDate: row.startDate ? isoDay(row.startDate) : null,
        endDate: isoDay(row.endDate),
        answers: row.answers
          .map((answer) => ({ choice: answer.choice, pct: answer.pct.toNumber() }))
          .sort((a, b) => b.pct - a.pct || a.choice.localeCompare(b.choice)),
      })),
    };
  }));

  return {
    cycle: PRIMARY_CYCLE,
    series: series
      .filter((item): item is PrimarySeries => item !== null)
      .sort((a, b) => (a.state ?? '').localeCompare(b.state ?? '') || a.party.localeCompare(b.party)),
    syncedAt: syncedAt.toISOString(),
    attribution: { text: VOTEHUB_ATTRIBUTION, url: VOTEHUB_HOMEPAGE_URL, licenseUrl: VOTEHUB_LICENSE_URL },
  };
}
