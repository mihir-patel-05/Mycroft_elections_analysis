/** The scheduler's entry point for the daily signal archive (F-50): the process's database, live feed and polls. */
import { prisma } from '../../config/database.js';
import { getPollsDb } from '../../config/polls-database.js';
import { kalshiLiveFeed } from '../kalshi/live-feed.js';
import { runSignalArchive, type ArchiveRun } from './archive.js';

export async function runDailySignalArchive(now = new Date()): Promise<ArchiveRun> {
  return runSignalArchive({ db: prisma, feed: kalshiLiveFeed, pollsDb: getPollsDb(), now });
}

export function archiveLine(why: string, run: ArchiveRun): string {
  const skipped = run.skipped.length ? `; skipped ${run.skipped.join('; ')}` : '';
  return `🗄️  Signal archive (${why}) for ${run.day}: ${run.written} new of ${run.kalshi} Kalshi prices, ${run.polls} race poll averages and ${run.national} national ones${skipped}`;
}
