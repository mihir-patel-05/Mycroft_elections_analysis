#!/usr/bin/env tsx
/**
 * Search for news about the 2028 presidential race. See src/features/election-news/ and specs/021-2028-news.
 *
 * Needs NEWS_2028_ENABLED=true, a reachable DATABASE_URL, APIFY_TOKEN and APIFY_NEWS_ACTOR_ID. The schedule in `api`
 * runs the same thing once a day, under the same lease.
 *
 * Usage:
 *   npm run sync:news-2028
 *   npm run sync:news-2028 -- --dry-run   # print the searches, days and cost; no Apify or AI call
 */

import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { electionNewsProblem, electionNewsSettings, electionNewsStore, runElectionNews } from '../features/election-news/run.js';
import { ensureElectionNewsSource, planElectionNews } from '../features/election-news/sync.js';
import { SyncAlreadyRunningError } from '../services/sync-lock.service.js';

async function dryRun(): Promise<void> {
  const settings = electionNewsSettings();
  const source = await ensureElectionNewsSource(prisma);
  const { searches, days, spend, plan, perSearch, pollsUnreadable, peopleFromLastRun } = await planElectionNews(prisma, source.id, settings, new Date());
  const { dailyUsd, totalUsd } = settings.budget;
  console.log('📰 2028 news dry run (no Apify or AI call)');
  console.log(`  Actor: ${env.APIFY_NEWS_ACTOR_ID ? '(configured)' : '(not set)'}, $${settings.pricePer1000Usd.toFixed(2)} per 1,000 articles`);
  console.log(`  ${searches.length} searches over the past ${days === 1 ? 'day' : `${days} days`}:`);
  for (const { query, party } of searches) console.log(`    ${party ?? '-'}  ${query}`);
  if (pollsUnreadable) console.log(`  ⚠️  Polls could not be read${peopleFromLastRun ? ', so the people of the last good run are included' : ''}`);
  console.log(`  Spend: $${spend.last24hUsd.toFixed(2)} of $${dailyUsd.toFixed(2)} in the last 24 hours, $${spend.totalUsd.toFixed(2)} of $${totalUsd.toFixed(2)} in the last 30 days`);
  console.log(plan.ok
    ? `  Would ask for up to ${perSearch} results per search, estimated $${plan.estimateUsd.toFixed(2)}, capped at $${plan.maxChargeUsd.toFixed(2)}`
    : `  Would skip: ${plan.reason}`);
  const storeDescription = electionNewsStore().describe;
  const storeType = storeDescription.startsWith('bucket ') ? 'bucket' : 'disk';
  console.log(`  Answers storage: ${storeType}`);
  console.log(`  Labels: code${env.NEWS_2028_AI_ENABLED ? `, then ${env.ANTHROPIC_API_KEY ? env.NEWS_2028_AI_MODEL : 'no AI, because ANTHROPIC_API_KEY is not set'}` : ''}`);
  const problem = electionNewsProblem();
  if (problem) console.log('  ⚠️  A real run would fail due to invalid or missing configuration (details redacted from logs)');
  if (!env.NEWS_2028_ENABLED) console.log('  ⚠️  A real run would do nothing: NEWS_2028_ENABLED is off');
}

async function main(): Promise<void> {
  try {
    if (process.argv.includes('--dry-run')) {
      await dryRun();
      await prisma.$disconnect();
      process.exit(0);
    }
    if (!env.NEWS_2028_ENABLED) {
      console.log('📰 NEWS_2028_ENABLED is off; no 2028 news run. Set it to true on this service to turn it on.');
      await prisma.$disconnect();
      process.exit(0);
    }
    const stats = await runElectionNews();
    console.log(`📰 2028 news run ${stats.status}: ${stats.newArticles} new of ${stats.usable} articles, $${stats.costUsd.toFixed(4)}${stats.reason ? ` (${stats.reason})` : ''}`);
    await prisma.$disconnect();
    // An over-budget skip is the budget working, not a failure.
    process.exit(stats.status === 'FAILED' ? 1 : 0);
  } catch (error) {
    if (error instanceof SyncAlreadyRunningError) {
      console.log('📰 2028 news run skipped: another run holds the lease');
      await prisma.$disconnect();
      process.exit(0);
    }
    console.error('❌ 2028 news run failed:', error instanceof Error ? error.message : error);
    await prisma.$disconnect();
    process.exit(1);
  }
}

main();
