/**
 * The national environment: presidential approval, favorability and the generic congressional ballot.
 *
 * The sync stores these polls (poll-sync.ts), and this reads them from the polls database and averages them with the
 * same method as race polls (`polls-avg-v1`, see average.ts). Without a polls database, or before its first national
 * sync, the same polls are read from VoteHub instead and kept in memory for `NATIONAL_CACHE_MS`. Browsers never call
 * VoteHub. Polls via VoteHub, CC BY 4.0: credit it wherever these are shown.
 *
 * No pollster asks a generic Senate ballot, so there is none here; the generic congressional
 * ballot is the House question, and the simulator derives its swings from it in code.
 */
import type { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { safeErrorText } from '../../utils/safe-error.js';
import { computeAverage, POLL_AVERAGE_METHOD, type AverageInputPoll, type PollAverage } from './average.js';
import { PollsNotLoadedError, type ReadOptions } from './poll-read.js';
import {
  normalizeParty,
  parseVoteHubPoll,
  VOTEHUB_ATTRIBUTION,
  VOTEHUB_HOMEPAGE_URL,
  VOTEHUB_LICENSE_URL,
  type PollPopulationCode,
  type SubjectPollType,
  type VoteHubClient,
} from './votehub-client.js';

/** VoteHub's approval polls cover several subjects (Congress, the Supreme Court); this is the president's. */
export const APPROVAL_SUBJECT = 'Donald Trump';
/** The people VoteHub has favorability polls of, in the order they are shown. */
export const FAVORABILITY_SUBJECTS = ['Donald Trump', 'JD Vance'] as const;
/** The generic ballot polls for this cycle carry the subject "2026". */
export const GENERIC_BALLOT_CYCLE = '2026';
/** Without a polls database, VoteHub is read at most this often: a few requests a day. */
export const NATIONAL_CACHE_MS = 3 * 60 * 60 * 1000;
/** How long an answer from the polls database is kept. Syncs run every 3 hours. */
export const NATIONAL_DB_CACHE_MS = 5 * 60 * 1000;
/** How many of the newest polls each series lists under its average. */
const RECENT_POLLS = 8;
/** Months of polls in every series; the averages use the last 30 days. */
const MAX_POLLS_READ = 500;

export interface NationalPoll {
  id: string;
  pollster: string;
  /** YYYY-MM-DD */
  startDate: string | null;
  endDate: string;
  sampleSize: number | null;
  population: PollPopulationCode;
  /** A party the sponsor works for, as VoteHub marks it ("DEM", "REP"), or null. */
  partisan: string | null;
  url: string | null;
  inAverage: boolean;
  answers: Array<{ choice: string; pct: number }>;
}

interface SeriesBase {
  status: PollAverage['status'];
  windowDays: number;
  pollsterCount: number;
  newestEndDate: string | null;
  /** The newest polls, newest first, whether or not they are in the average. */
  recent: NationalPoll[];
}

export interface ApprovalSeries extends SeriesBase {
  subject: string;
  /** Averages in percent, null unless `status` is "average". */
  approve: number | null;
  disapprove: number | null;
  /** Approve minus disapprove in points. */
  net: number | null;
}

export interface FavorabilitySeries extends SeriesBase {
  subject: string;
  favorable: number | null;
  unfavorable: number | null;
  /** Favorable minus unfavorable in points. */
  net: number | null;
}

export interface GenericBallotSeries extends SeriesBase {
  dem: number | null;
  rep: number | null;
  /** Democratic minus Republican share in points: positive is a Democratic lead. */
  margin: number | null;
}

export interface NationalEnvironment {
  method: string;
  /** YYYY-MM-DD the averages are measured from. */
  asOf: string;
  /** When these polls were last read from VoteHub (ISO): the last sync that got them, or the direct read. */
  fetchedAt: string;
  approval: ApprovalSeries;
  /** One per person in `FAVORABILITY_SUBJECTS`, in that order. */
  favorability: FavorabilitySeries[];
  genericBallot: GenericBallotSeries;
  source: { name: string; attribution: string; licenseUrl: string; homepageUrl: string };
}

/** A poll as the series read it: what is shown, and whether a party or campaign released it. */
export type SubjectPoll = Omit<NationalPoll, 'inAverage'> & { isInternal: boolean };

/**
 * One national poll record, or null when it can't be read: no pollster or end date, another
 * subject, or fewer than two answers between 0 and 100. `subject` is matched exactly.
 */
export function parseNationalPoll(raw: unknown, subject: string): SubjectPoll | null {
  const parsed = parseVoteHubPoll(raw);
  if (!parsed.ok || parsed.poll.office !== null || parsed.poll.subject !== subject) return null;
  const { externalId, pollster, startDate, endDate, sampleSize, population, partisan, isInternal, url, answers } = parsed.poll;
  return { id: externalId, pollster, startDate, endDate, sampleSize, population, partisan, isInternal, url, answers: answers.map(({ choice, pct }) => ({ choice, pct })) };
}

type SeriesType = Exclude<SubjectPollType, 'presidential-primary'>;

/** The two answers each question is about, as VoteHub writes them. Any other answer ("Not sure") is never averaged. */
const PAIRS: Record<SeriesType, { first: string; second: string; keyOf(choice: string): string | null }> = {
  approval: { first: 'approve', second: 'disapprove', keyOf: (choice) => /^(dis)?approve$/i.exec(choice)?.[0].toLowerCase() ?? null },
  favorability: { first: 'favorable', second: 'unfavorable', keyOf: (choice) => /^(un)?favorable$/i.exec(choice)?.[0].toLowerCase() ?? null },
  'generic-ballot': {
    first: 'DEM',
    second: 'REP',
    keyOf: (choice) => {
      const party = normalizeParty(choice);
      return party === 'DEM' || party === 'REP' ? party : null;
    },
  },
};

const round1 = (value: number) => Math.round(value * 10) / 10;

export interface AveragedSeries {
  base: SeriesBase;
  average: PollAverage;
  /** The two shares in percent and the first minus the second. Null unless `base.status` is "average". */
  first: number | null;
  second: number | null;
  net: number | null;
}

/**
 * The average for one series over its polls. Only the two answers that matter are averaged
 * (approve and disapprove, or Democrat and Republican), so "Not sure" never counts. Polls a
 * party's committee sponsored are listed but left out, as campaign internals are for races.
 */
export function averageSeries(type: SeriesType, polls: SubjectPoll[], asOf: string): AveragedSeries {
  const { first, second, keyOf } = PAIRS[type];
  const inputs: AverageInputPoll[] = polls.map((poll) => ({
    id: poll.id,
    pollster: poll.pollster,
    endDate: poll.endDate,
    sampleSize: poll.sampleSize,
    population: poll.population,
    isInternal: poll.isInternal,
    answers: poll.answers.flatMap((answer) => {
      const key = keyOf(answer.choice);
      return key ? [{ choice: key, pct: answer.pct, party: null, candidateFecId: null }] : [];
    }),
  })).filter((poll) => poll.answers.length === 2);

  const average = computeAverage(inputs, asOf);
  const used = new Set(average.pollIds);
  const share = (key: string) => (average.status === 'average' ? average.candidates.find((candidate) => candidate.name === key)?.pct ?? null : null);
  const kept = new Set(inputs.map((poll) => poll.id));
  const recent = polls
    .filter((poll) => kept.has(poll.id) && poll.endDate <= asOf)
    .sort((a, b) => b.endDate.localeCompare(a.endDate) || a.pollster.localeCompare(b.pollster))
    .slice(0, RECENT_POLLS)
    .map(({ isInternal: _internal, ...poll }) => ({ ...poll, inAverage: used.has(poll.id) }));
  const [a, b] = [share(first), share(second)];
  return {
    base: { status: average.status, windowDays: average.windowDays, pollsterCount: average.pollsterCount, newestEndDate: average.newestEndDate, recent },
    average,
    first: a,
    second: b,
    net: a === null || b === null ? null : round1(a - b),
  };
}

export interface NationalSeries {
  approval: AveragedSeries;
  favorability: Array<{ subject: string; series: AveragedSeries }>;
  genericBallot: AveragedSeries;
}

/** Every national series averaged as of one day, from the polls `pollsOf` gives for each type and subject. */
export function averageNational(pollsOf: (type: SeriesType, subject: string) => SubjectPoll[], asOf: string): NationalSeries {
  const series = (type: SeriesType, subject: string) => averageSeries(type, pollsOf(type, subject), asOf);
  return {
    approval: series('approval', APPROVAL_SUBJECT),
    favorability: FAVORABILITY_SUBJECTS.map((subject) => ({ subject, series: series('favorability', subject) })),
    genericBallot: series('generic-ballot', GENERIC_BALLOT_CYCLE),
  };
}

function toEnvironment({ approval, favorability, genericBallot }: NationalSeries, asOf: string, fetchedAt: Date): NationalEnvironment {
  return {
    method: POLL_AVERAGE_METHOD,
    asOf,
    fetchedAt: fetchedAt.toISOString(),
    approval: { ...approval.base, subject: APPROVAL_SUBJECT, approve: approval.first, disapprove: approval.second, net: approval.net },
    favorability: favorability.map(({ subject, series }) => ({ ...series.base, subject, favorable: series.first, unfavorable: series.second, net: series.net })),
    genericBallot: { ...genericBallot.base, dem: genericBallot.first, rep: genericBallot.second, margin: genericBallot.net },
    source: { name: 'VoteHub', attribution: VOTEHUB_ATTRIBUTION, licenseUrl: VOTEHUB_LICENSE_URL, homepageUrl: VOTEHUB_HOMEPAGE_URL },
  };
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** From raw VoteHub records, when there is no polls database to read. */
export function buildNationalEnvironment(raw: { approval: unknown[]; favorability: unknown[]; genericBallot: unknown[] }, now: Date): NationalEnvironment {
  const records = { approval: raw.approval, favorability: raw.favorability, 'generic-ballot': raw.genericBallot };
  const series = averageNational((type, subject) => records[type].flatMap((record) => parseNationalPoll(record, subject) ?? []), isoDay(now));
  return toEnvironment(series, isoDay(now), now);
}

async function storedPolls(db: PollsPrismaClient, type: SeriesType, subject: string, source?: string): Promise<SubjectPoll[]> {
  const rows = await db.poll.findMany({
    where: { pollType: type, subject, status: 'PUBLISHED', ...(source ? { source } : {}) },
    orderBy: [{ endDate: 'desc' }, { pollster: 'asc' }, { id: 'asc' }],
    take: MAX_POLLS_READ,
    select: {
      id: true, pollster: true, startDate: true, endDate: true, sampleSize: true, population: true, partisan: true, isInternal: true, url: true,
      answers: { orderBy: { sortOrder: 'asc' }, select: { choice: true, pct: true } },
    },
  });
  return rows.map((row) => ({
    ...row,
    startDate: row.startDate ? isoDay(row.startDate) : null,
    endDate: isoDay(row.endDate),
    answers: row.answers.map((answer) => ({ choice: answer.choice, pct: answer.pct.toNumber() })),
  }));
}

/** Every national series from the stored polls, averaged as of `asOf` (YYYY-MM-DD). The daily archive reads this too. */
export async function readNationalSeries(db: PollsPrismaClient, asOf: string, source?: string): Promise<NationalSeries> {
  const wanted: Array<[SeriesType, string]> = [
    ['approval', APPROVAL_SUBJECT],
    ...FAVORABILITY_SUBJECTS.map((subject): [SeriesType, string] => ['favorability', subject]),
    ['generic-ballot', GENERIC_BALLOT_CYCLE],
  ];
  const stored = new Map(await Promise.all(wanted.map(async ([type, subject]) => [`${type}:${subject}`, await storedPolls(db, type, subject, source)] as const)));
  return averageNational((type, subject) => stored.get(`${type}:${subject}`) ?? [], asOf);
}

/**
 * When a sync last got every one of these poll types: each poll the source still lists is stamped with the time of the
 * run that saw it, so a run in which one type failed does not count for that type. Null when one was never synced.
 */
export async function lastSeen(db: PollsPrismaClient, types: readonly SubjectPollType[], source?: string): Promise<Date | null> {
  const newest = await Promise.all(types.map(async (pollType) => {
    const { _max } = await db.poll.aggregate({ where: { pollType, ...(source ? { source } : {}) }, _max: { lastSeenAt: true } });
    return _max.lastSeenAt;
  }));
  return newest.reduce((oldest, at) => (oldest === null || at === null ? null : at < oldest ? at : oldest));
}

/** From the polls database. Throws `PollsNotLoadedError` before the first sync that has national polls. */
export async function readNationalEnvironment(db: PollsPrismaClient, options: ReadOptions = {}): Promise<NationalEnvironment> {
  const { now = new Date(), source } = options;
  // The generic ballot is closed for 2026, so how old it is says nothing about the sync.
  const fetchedAt = await lastSeen(db, ['approval', 'favorability'], source);
  if (!fetchedAt) throw new PollsNotLoadedError();
  return toEnvironment(await readNationalSeries(db, isoDay(now), source), isoDay(now), fetchedAt);
}

/** Straight from VoteHub, in one request for each type. */
export async function fetchNationalEnvironment(client: Pick<VoteHubClient, 'getNewestPolls'>, now: Date): Promise<NationalEnvironment> {
  // One page is months of polls; the averages use the last 30 days.
  const newest = (type: SeriesType) => client.getNewestPolls(type);
  const [approval, favorability, genericBallot] = await Promise.all([newest('approval'), newest('favorability'), newest('generic-ballot')]);
  return buildNationalEnvironment({ approval, favorability, genericBallot }, now);
}

/**
 * Keeps one answer for `ttlMs`. Concurrent requests share one load. If a load fails, the last good answer is served
 * (marked by its `fetchedAt`) and the next request tries again; with no good answer yet, the error is thrown.
 */
export class LastGoodCache<T> {
  private value: { data: T; at: number } | null = null;
  private pending: Promise<T> | null = null;

  constructor(
    private readonly name: string,
    private readonly ttlMs: number,
    private readonly load: (now: Date) => Promise<T>,
    private readonly now: () => number = Date.now,
  ) {}

  async get(): Promise<T> {
    if (this.value && this.now() - this.value.at < this.ttlMs) return this.value.data;
    this.pending ??= this.refresh().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async refresh(): Promise<T> {
    const at = this.now();
    try {
      const data = await this.load(new Date(at));
      this.value = { data, at };
      return data;
    } catch (error) {
      if (!this.value) throw error;
      console.warn(`${this.name} refresh failed; serving the last good answer: ${safeErrorText(error)}`);
      return this.value.data;
    }
  }
}

/**
 * What GET /api/polls/national answers from: the polls database when it has national polls, and VoteHub itself when
 * there is no database, it has none yet, or it can't be read and has not answered since this process started.
 */
export function nationalReader(db: PollsPrismaClient | null, client: Pick<VoteHubClient, 'getNewestPolls'>, options: { now?: () => number; source?: string } = {}) {
  const direct = new LastGoodCache('National polls (VoteHub)', NATIONAL_CACHE_MS, (now) => fetchNationalEnvironment(client, now), options.now);
  if (!db) return () => direct.get();
  const stored = new LastGoodCache('National polls (database)', NATIONAL_DB_CACHE_MS, (now) => readNationalEnvironment(db, { now, source: options.source }), options.now);
  return async () => {
    try {
      return await stored.get();
    } catch (error) {
      if (!(error instanceof PollsNotLoadedError)) console.error('National polls could not be read from the database; asking VoteHub:', safeErrorText(error));
      return direct.get();
    }
  };
}
