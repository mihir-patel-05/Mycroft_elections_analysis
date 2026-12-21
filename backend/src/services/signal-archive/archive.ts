/**
 * The daily signal archive (F-50, #175): once a day, every signal we already have for every race that has one, in
 * signal_archive, so a later screen can show it as of that day.
 *
 * - Kalshi: each priced market on the live board (2026 and followed), `kalshi:<market ticker>`, in dollars (0 to 1).
 *   Only while the socket is live, so a stale board is never archived as the day's price.
 * - Polls: each candidate in a race whose `polls-avg-v1` average has the status `average`, `polls-avg-v1:<key>`, in
 *   percent. `too_few`, `stale` and `none` write nothing, as the site shows no average for them.
 *
 * The day is New York's calendar date. Rows are inserted with skipDuplicates, so the first value of a day stays and a
 * second run that day adds only what is missing (a market added since, prices after the feed came back).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { quoteFraction, validPrice } from '../kalshi/shared.js';
import type { PollAverage } from '../polls/average.js';
import { getRaceAverages, PollsNotLoadedError } from '../polls/poll-read.js';

export const ARCHIVE_TIME_ZONE = 'America/New_York';

export interface ArchiveRow {
  raceKey: string;
  signal: string;
  /** Midnight UTC of the New York date; stored as a DATE. */
  day: Date;
  value: number;
  unit: 'usd' | 'pct';
  source: 'kalshi' | 'votehub';
  detail: Prisma.InputJsonObject;
  capturedAt: Date;
}

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: ARCHIVE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFormat = new Intl.DateTimeFormat('en-US', { timeZone: ARCHIVE_TIME_ZONE, hour: '2-digit', hourCycle: 'h23' });

/** `YYYY-MM-DD` in New York. */
export function newYorkDay(now: Date): string {
  return dayFormat.format(now);
}

/** 0 to 23 in New York. */
export function newYorkHour(now: Date): number {
  return Number(hourFormat.format(now));
}

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const round4 = (value: number | null) => (value === null ? null : Math.round(value * 10_000) / 10_000);

export interface PriceInput {
  market: { ticker: string; eventTicker: string; race: string; outcome: string; party: 'D' | 'R' | null };
  bid?: string;
  ask?: string;
  last?: string;
  updatedAt: string | null;
}

/** One row per priced market. A market with no quote has no row, never a 0. */
export function kalshiRows(inputs: PriceInput[], day: string, capturedAt: Date): ArchiveRow[] {
  return inputs.flatMap(({ market, bid, ask, last, updatedAt }) => {
    const quote = quoteFraction(bid, ask, last);
    if (!quote) return [];
    return [{
      raceKey: market.race,
      signal: `kalshi:${market.ticker}`,
      day: asDate(day),
      value: quote.price,
      unit: 'usd' as const,
      source: 'kalshi' as const,
      detail: {
        eventTicker: market.eventTicker,
        outcome: market.outcome,
        party: market.party,
        priceType: quote.priceType,
        yesBid: round4(validPrice(bid)),
        yesAsk: round4(validPrice(ask)),
        priceUpdatedAt: updatedAt,
      },
      capturedAt,
    }];
  });
}

/** One row per candidate in each race with a real average (two or more pollsters in the window). */
export function pollRows(averages: Record<string, PollAverage>, day: string, capturedAt: Date): ArchiveRow[] {
  return Object.entries(averages).flatMap(([race, average]) => average.status !== 'average' ? [] : average.candidates.map((candidate) => ({
    raceKey: race,
    signal: `${average.method}:${candidate.key}`,
    day: asDate(day),
    value: candidate.pct,
    unit: 'pct' as const,
    source: 'votehub' as const,
    detail: {
      name: candidate.name,
      party: candidate.party,
      candidateFecId: candidate.candidateFecId,
      pollsterCount: average.pollsterCount,
      newestEndDate: average.newestEndDate,
      windowDays: average.windowDays,
      asOf: average.asOf,
    },
    capturedAt,
  })));
}

const BATCH = 1_000;

/** Inserts only; rows the day already has are skipped. Returns rows added. */
export async function writeArchive(db: Pick<PrismaClient, 'signalArchive'>, rows: ArchiveRow[]): Promise<number> {
  let written = 0;
  for (let index = 0; index < rows.length; index += BATCH) {
    const { count } = await db.signalArchive.createMany({ data: rows.slice(index, index + BATCH), skipDuplicates: true });
    written += count;
  }
  return written;
}

export interface ArchiveDeps {
  db: Pick<PrismaClient, 'signalArchive'>;
  /** The live feed; null when there is none in this process. */
  feed: { status: string; priceInputs(): PriceInput[] } | null;
  pollsDb: PollsPrismaClient | null;
  now?: Date;
  /** Read only this poll source. Tests use their own; normally every source, as the site reads them. */
  pollSource?: string;
}

export interface ArchiveRun {
  day: string;
  /** Rows offered from each source; `written` is how many the day did not have yet. */
  kalshi: number;
  polls: number;
  written: number;
  /** Why a source gave nothing, in words for the log. */
  skipped: string[];
}

/**
 * Archives today's signals. A source that can't be read is skipped and named in `skipped`, so the others still run.
 * Throws only when the archive itself can't be written.
 */
export async function runSignalArchive(deps: ArchiveDeps): Promise<ArchiveRun> {
  const now = deps.now ?? new Date();
  const day = newYorkDay(now);
  const skipped: string[] = [];

  let kalshi: ArchiveRow[] = [];
  if (!deps.feed) skipped.push('Kalshi: no live feed in this process');
  else if (deps.feed.status !== 'live') skipped.push(`Kalshi: the feed is ${deps.feed.status}, so its prices may be stale`);
  else kalshi = kalshiRows(deps.feed.priceInputs(), day, now);

  let polls: ArchiveRow[] = [];
  if (!deps.pollsDb) skipped.push('Polls: POLLS_DATABASE_URL is not set');
  else {
    try {
      polls = await readPollRows(deps.pollsDb, day, now, deps.pollSource);
      if (polls.length === 0) skipped.push('Polls: no race has a current average');
    } catch (error) {
      skipped.push(error instanceof PollsNotLoadedError ? 'Polls: never synced' : `Polls: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const written = await writeArchive(deps.db, [...kalshi, ...polls]);
  return { day, kalshi: kalshi.length, polls: polls.length, written, skipped };
}

async function readPollRows(pollsDb: PollsPrismaClient, day: string, capturedAt: Date, source?: string): Promise<ArchiveRow[]> {
  const races = await pollsDb.poll.findMany({
    where: { status: 'PUBLISHED', raceCode: { not: null }, ...(source ? { source } : {}) },
    distinct: ['raceCode'],
    select: { raceCode: true },
  });
  const codes = races.flatMap((race) => (race.raceCode ? [race.raceCode] : []));
  if (codes.length === 0) return [];
  // Averaged as of the archive's New York day, so the window matches the day the row is filed under.
  const { averages } = await getRaceAverages(pollsDb, codes, { now: new Date(`${day}T12:00:00Z`), source });
  return pollRows(averages, day, capturedAt);
}
