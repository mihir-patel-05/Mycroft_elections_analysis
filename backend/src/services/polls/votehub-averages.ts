/**
 * VoteHub's own published averages, kept beside the polls and never mixed with ours (`polls-avg-v1`).
 *
 * They give the history from before we stored national polls. The first refresh reads every day of each series; after
 * that, once a day adds the days that ended since. Rows are only ever added, and only for days that are over in New
 * York, because VoteHub moves the current day's value until it ends. A day stays as we first read it.
 *
 * The endpoint is not in VoteHub's documentation, so it may change without notice. A series that can't be read is
 * recorded on the run and skipped: what is stored stays, and the poll sync that called this is not affected.
 */
import type { Prisma, PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { safeErrorText } from '../../utils/safe-error.js';
import { newYorkDay } from '../signal-archive/archive.js';
import { PollsNotLoadedError } from './poll-read.js';
import { VOTEHUB_ATTRIBUTION, VOTEHUB_HOMEPAGE_URL, VOTEHUB_LICENSE_URL, VOTEHUB_PARSER_VERSION, type VoteHubClient } from './votehub-client.js';

/** The sync runs of this refresh carry their own source, so they never count as a poll sync. */
export const AVERAGES_SOURCE = 'votehub-averages';
export const AVERAGE_SERIES = ['trump_approval', 'trump_favorability', 'vance_favorability', 'generic_ballot_2026', 'dem_primary_2028', 'gop_primary_2028'] as const;
/** Under a day, so a schedule that runs a little early still refreshes once a day. */
const REFRESH_AFTER_MS = 20 * 60 * 60 * 1000;
const BATCH = 1_000;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export interface AveragesRefresh {
  status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED';
  inserted: number;
  series: Array<{ series: string; days: number; inserted: number; error?: string }>;
}

export interface RefreshOptions {
  now?: Date;
  log?: (message: string) => void;
  /** Tests name their own series and run source, so they never touch real rows. */
  series?: readonly string[];
  source?: string;
}

/** Reads each series and adds the days we don't have. Null when it already ran today. */
export async function refreshVoteHubAverages(db: PollsPrismaClient, client: Pick<VoteHubClient, 'getAverage' | 'requestCount'>, options: RefreshOptions = {}): Promise<AveragesRefresh | null> {
  const { now = new Date(), log = console.log, series: wanted = AVERAGE_SERIES, source = AVERAGES_SOURCE } = options;
  const done = await db.pollSyncRun.findFirst({ where: { source, status: 'SUCCEEDED', startedAt: { gt: new Date(now.getTime() - REFRESH_AFTER_MS) } }, select: { id: true } });
  if (done) return null;

  const run = await db.pollSyncRun.create({ data: { source, status: 'RUNNING', parserVersion: VOTEHUB_PARSER_VERSION, startedAt: now } });
  const requestsBefore = client.requestCount;
  const today = newYorkDay(now);
  const series: AveragesRefresh['series'] = [];
  let fetched = 0;
  for (const key of wanted) {
    try {
      const points = (await client.getAverage(key)).filter((point) => point.day < today);
      fetched += points.length;
      let inserted = 0;
      for (let index = 0; index < points.length; index += BATCH) {
        const { count } = await db.voteHubAverage.createMany({
          data: points.slice(index, index + BATCH).map(({ day, ...point }) => ({ series: key, day: new Date(`${day}T00:00:00Z`), ...point, fetchedAt: now })),
          skipDuplicates: true,
        });
        inserted += count;
      }
      series.push({ series: key, days: new Set(points.map((point) => point.day)).size, inserted });
    } catch (error) {
      const message = safeErrorText(error);
      series.push({ series: key, days: 0, inserted: 0, error: message });
      log(`  VoteHub average ${key}: not refreshed, ${message}`);
    }
  }

  const failed = series.filter((item) => item.error);
  const status = failed.length === series.length ? 'FAILED' : failed.length > 0 ? 'PARTIAL' : 'SUCCEEDED';
  const inserted = series.reduce((total, item) => total + item.inserted, 0);
  await db.pollSyncRun.update({
    where: { id: run.id },
    data: {
      status,
      completedAt: new Date(),
      requestCount: client.requestCount - requestsBefore,
      fetched,
      inserted,
      unchanged: fetched - inserted,
      errorSummary: failed.length ? failed.map((item) => `${item.series}: ${item.error}`).join('; ').slice(0, 2000) : null,
      metadata: { series } as unknown as Prisma.InputJsonValue,
    },
  });
  return { status, inserted, series };
}

export interface TrendSeries { key: string; measure: VoteHubTrend['measure']; subject: string; first: string; second: string }

/** The two-answer series the home page draws. The primaries' averages are stored and not served. */
export const TREND_SERIES: readonly TrendSeries[] = [
  { key: 'trump_approval', measure: 'approval', subject: 'Donald Trump', first: 'approve', second: 'disapprove' },
  { key: 'trump_favorability', measure: 'favorability', subject: 'Donald Trump', first: 'favorable', second: 'unfavorable' },
  { key: 'vance_favorability', measure: 'favorability', subject: 'JD Vance', first: 'favorable', second: 'unfavorable' },
  { key: 'generic_ballot_2026', measure: 'generic-ballot', subject: '2026', first: 'dem', second: 'rep' },
];

export interface VoteHubTrend {
  key: string;
  measure: 'approval' | 'favorability' | 'generic-ballot';
  subject: string;
  /** What the two numbers of a point are: "approve" and "disapprove", "favorable" and "unfavorable", "dem" and "rep". */
  answers: [string, string];
  /** `[YYYY-MM-DD, first, second]` in percent, oldest first. A day without both is left out. */
  points: Array<[string, number, number]>;
}

export interface VoteHubTrends {
  /** Whose averages these are. Never ours. */
  calculatedBy: 'VoteHub';
  series: VoteHubTrend[];
  /** When a day was last added (ISO). */
  fetchedAt: string;
  source: { name: string; attribution: string; licenseUrl: string; homepageUrl: string };
}

/** The stored history of each series, a series without any left out. Throws `PollsNotLoadedError` when there is none at all. */
export async function readVoteHubTrends(db: PollsPrismaClient, wanted = TREND_SERIES): Promise<VoteHubTrends> {
  const where = { series: { in: wanted.map((item) => item.key) } };
  const [rows, newest] = await Promise.all([
    db.voteHubAverage.findMany({ where, orderBy: { day: 'asc' }, select: { series: true, day: true, choice: true, pct: true } }),
    db.voteHubAverage.aggregate({ where, _max: { fetchedAt: true } }),
  ]);
  if (!newest._max.fetchedAt) throw new PollsNotLoadedError();
  const days = new Map<string, Map<string, Map<string, number>>>();
  for (const row of rows) {
    const bySeries = days.get(row.series) ?? new Map<string, Map<string, number>>();
    days.set(row.series, bySeries);
    const day = isoDay(row.day);
    bySeries.set(day, (bySeries.get(day) ?? new Map<string, number>()).set(row.choice, row.pct.toNumber()));
  }
  return {
    calculatedBy: 'VoteHub',
    series: wanted.flatMap(({ key, measure, subject, first, second }): VoteHubTrend[] => {
      const points = [...(days.get(key) ?? [])].flatMap(([day, shares]): VoteHubTrend['points'] => {
        const [a, b] = [shares.get(first), shares.get(second)];
        return a === undefined || b === undefined ? [] : [[day, a, b]];
      });
      return points.length ? [{ key, measure, subject, answers: [first, second], points }] : [];
    }),
    fetchedAt: newest._max.fetchedAt.toISOString(),
    source: { name: 'VoteHub', attribution: VOTEHUB_ATTRIBUTION, licenseUrl: VOTEHUB_LICENSE_URL, homepageUrl: VOTEHUB_HOMEPAGE_URL },
  };
}
