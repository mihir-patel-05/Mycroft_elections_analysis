/**
 * FEC Data Sync Scheduler
 * Runs automated data synchronization jobs on a weekly schedule
 *
 * Schedule: Every Sunday, Tuesday, Thursday at 2:00 AM EST
 * Cron expression: '0 2 * * 0,2,4'
 */

import cron from 'node-cron';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { FecRateLimitedError, isFecAuthError } from '../config/fec-client.js';
import { candidateService } from '../services/candidate.service.js';
import { financeService } from '../services/finance.service.js';
import { runScheduleESync } from '../services/outside-spending/run-schedule-e-sync.js';
import { runFredSync } from '../services/fred/run-fred-sync.js';
import { runPollSync } from '../services/polls/run-poll-sync.js';
import { newsConfigProblem, runNewsSync } from '../services/news/run-news-sync.js';
import { electionNewsProblem, runElectionNews, withoutSecrets } from '../features/election-news/run.js';
import { syncIdeologyScores } from '../services/ideology.service.js';
import { electionService } from '../services/election.service.js';
import { fecApiService, type FECCommittee } from '../services/fec-api.service.js';
import { loadNomineeRoster, prunePrimaryLosers } from '../services/primary-pruning.service.js';
import { runBallotSync } from '../services/ballot/run-ballot-sync.js';
import {
  acquireSyncLease,
  recoverStaleSyncLogs,
  releaseSyncLease,
  SyncAlreadyRunningError,
} from '../services/sync-lock.service.js';
import { readMonitoringConfig } from '../services/monitoring/config.js';
import { scheduleStaleDataCheck } from '../services/monitoring/stale-data.js';

// Configuration for scheduled syncs
const SYNC_CONFIG = {
  // Offices to sync
  offices: ['S', 'H'] as const, // S = Senate, H = House

  // Current election cycle
  cycle: 2026,
};

interface SyncStats {
  candidatesSynced: number;
  candidatesErrors: number;
  financesSynced: number;
  financesErrors: number;
  committeesSynced: number;
  committeesErrors: number;
  receiptsSynced: number;
  disbursementsSynced: number;
  itemizedErrors: number;
  electionsCreated: number;
  candidateLinksCreated: number;
  electionErrors: number;
  primaryLosersDeleted: number;
  duration: number;
}

/** Claim the cross-process sync lease, or throw if another sync holds it. */
async function claimSyncLease(): Promise<string> {
  const recovered = await recoverStaleSyncLogs();
  if (recovered > 0) {
    console.warn(`⚠️  Marked ${recovered} abandoned sync log(s) as failed`);
  }

  const leaseToken = await acquireSyncLease('fec-full');
  if (!leaseToken) throw new SyncAlreadyRunningError();
  return leaseToken;
}

/**
 * Full sync with SyncLog tracking. Owns the lease from here on and always
 * releases it.
 */
async function executeSync(leaseToken: string): Promise<void> {
  const startTime = Date.now();

  // Create initial sync log entry
  let syncLog;
  try {
    syncLog = await prisma.syncLog.create({
      data: {
        syncType: 'full',
        status: 'started',
        metadata: {
          offices: [...SYNC_CONFIG.offices],
          cycles: [SYNC_CONFIG.cycle],
          scheduledSync: true,
        },
      },
    });
  } catch (error) {
    await releaseSyncLease('fec-full', leaseToken);
    throw error;
  }

  console.log('\n' + '='.repeat(70));
  console.log('🔄 SCHEDULED FEC DATA SYNC STARTED');
  console.log('='.repeat(70));
  console.log(`📅 Date: ${new Date().toISOString()}`);
  console.log(`🆔 Sync Log ID: ${syncLog.id}`);
  console.log(`🏛️  Offices: Senate & House`);
  console.log('='.repeat(70) + '\n');

  const stats: SyncStats = {
    candidatesSynced: 0,
    candidatesErrors: 0,
    financesSynced: 0,
    financesErrors: 0,
    committeesSynced: 0,
    committeesErrors: 0,
    receiptsSynced: 0,
    disbursementsSynced: 0,
    itemizedErrors: 0,
    electionsCreated: 0,
    candidateLinksCreated: 0,
    electionErrors: 0,
    primaryLosersDeleted: 0,
    duration: 0,
  };

  try {
    // Update status to running
    await prisma.syncLog.update({
      where: { id: syncLog.id },
      data: { status: 'running' },
    });

    // Step 0: With NOMINEES_ONLY, find who is on the general election ballot so
    // primary losers are neither saved nor kept. Step 3 reuses the committee list.
    let committeeList: FECCommittee[] | undefined;
    let nominees: Set<string> | undefined;
    const primaryLosers = new Set<string>();
    if (env.NOMINEES_ONLY) {
      committeeList = await fecApiService.getHouseSenateCommittees(SYNC_CONFIG.cycle);
      const roster = await loadNomineeRoster(SYNC_CONFIG.cycle, committeeList);
      if (roster.ok) nominees = roster.nominees;
      else console.log(`🗳️  Keeping primary losers for now: ${roster.reason}\n`);
    }

    // Step 1: Every active candidate with headline totals, in bulk. A failed
    // fetch aborts the run rather than publishing a partial candidate list.
    console.log('📥 STEP 1: Syncing Candidates + Headline Totals\n');

    for (const office of SYNC_CONFIG.offices) {
      const result = await candidateService.syncCandidatesWithTotals({
        office,
        cycle: SYNC_CONFIG.cycle,
        nominees,
      });
      stats.candidatesSynced += result.synced;
      stats.candidatesErrors += result.errors;
      for (const candidateId of result.primaryLosers) primaryLosers.add(candidateId);
    }

    // Primary losers saved by earlier runs, with their committees and itemized rows.
    if (nominees) {
      const pruned = await prunePrimaryLosers(SYNC_CONFIG.cycle, nominees, { apply: true });
      stats.primaryLosersDeleted = pruned.deleted.candidates;
      for (const candidate of pruned.dropped) primaryLosers.add(candidate.candidateId);
      console.log(
        `🗳️  Deleted ${pruned.deleted.candidates} primary losers, ${pruned.deleted.committees} committees, ` +
        `${pruned.deleted.receipts} receipts, ${pruned.deleted.disbursements} disbursements\n`
      );
    }

    console.log(
      `\n📊 Candidate Sync Summary: ${stats.candidatesSynced} synced, ${stats.candidatesErrors} errors\n`
    );

    // Step 2: Keep race shells and active FEC filing links in sync. This only
    // needs the candidate list from step 1, so it runs before the hours-long
    // step 3 and the map shows races minutes into a sync, not at the end.
    const elections = await electionService.generateElections(SYNC_CONFIG.cycle);
    stats.electionsCreated = elections.electionsCreated;
    stats.candidateLinksCreated = elections.candidateLinksCreated;
    stats.electionErrors = elections.errors;

    // Step 2b: Who is on each race's ballot, now that every race exists.
    if (env.BALLOT_SYNC_ENABLED) await runBallotJob('after the FEC sync');

    // Step 3: Committees and the full source breakdown for every funded
    // candidate, from OpenFEC's bulk committee endpoints (~115 requests in all
    // rather than two per candidate).
    console.log('📥 STEP 3: Syncing Committees + Detailed Totals\n');

    const committees = await candidateService.syncHouseSenateCommittees(SYNC_CONFIG.cycle, {
      committees: committeeList,
      skipCandidateIds: primaryLosers,
    });
    stats.committeesSynced = committees.synced;
    stats.committeesErrors = committees.errors;

    const finances = await financeService.syncDetailedTotalsBulk(SYNC_CONFIG.cycle, committees.committees);
    stats.financesSynced = finances.synced;
    stats.financesErrors = finances.errors;

    console.log(
      `\n📊 Finance Sync Summary: ${stats.financesSynced} synced, ${stats.financesErrors} errors`
    );
    console.log(
      `📊 Committee Sync Summary: ${stats.committeesSynced} synced, ${stats.committeesErrors} errors\n`
    );

    // Step 4: Refresh a bounded, oldest-first batch of itemized finance data.
    const itemized = await financeService.syncItemizedBatch(SYNC_CONFIG.cycle);
    stats.receiptsSynced = itemized.receiptsSynced;
    stats.disbursementsSynced = itemized.disbursementsSynced;
    stats.itemizedErrors = itemized.errors;
    console.log(
      `📄 Itemized finance: ${itemized.committeesProcessed} committees, ` +
      `${itemized.receiptsSynced} receipts, ${itemized.disbursementsSynced} disbursements, ` +
      `${itemized.errors} errors\n`
    );

    stats.duration = Date.now() - startTime;

    // Update sync log as completed
    await prisma.syncLog.update({
      where: { id: syncLog.id },
      data: {
        status: 'completed',
        recordsProcessed:
          stats.candidatesSynced +
          stats.financesSynced +
          stats.committeesSynced +
          stats.receiptsSynced +
          stats.disbursementsSynced +
          stats.electionsCreated +
          stats.candidateLinksCreated,
        recordsErrors:
          stats.candidatesErrors +
          stats.financesErrors +
          stats.committeesErrors +
          stats.itemizedErrors +
          stats.electionErrors,
        completedAt: new Date(),
        duration: stats.duration,
        metadata: {
          ...(syncLog.metadata as Record<string, any>),
          stats,
        } as any,
      },
    });

    console.log('\n' + '='.repeat(70));
    console.log('✅ SCHEDULED FEC DATA SYNC COMPLETED');
    console.log('='.repeat(70));
    console.log(`⏱️  Duration: ${(stats.duration / 1000 / 60).toFixed(2)} minutes`);
    console.log(
      `👥 Candidates: ${stats.candidatesSynced} synced, ${stats.candidatesErrors} errors`
    );
    console.log(`💰 Finances: ${stats.financesSynced} synced, ${stats.financesErrors} errors`);
    console.log(
      `🏢 Committees: ${stats.committeesSynced} synced, ${stats.committeesErrors} errors`
    );
    console.log(
      `🗳️  Elections: ${stats.electionsCreated} created, ${stats.candidateLinksCreated} candidate links`
    );
    console.log('='.repeat(70) + '\n');
  } catch (error: any) {
    console.error('\n❌ Fatal error during scheduled sync:', error);

    // Update sync log as failed
    await prisma.syncLog.update({
      where: { id: syncLog.id },
      data: {
        status: 'failed',
        errorMessage: isFecAuthError(error)
          ? 'OpenFEC rejected the API key (check FEC_API_KEY)'
          : error instanceof FecRateLimitedError
            ? `OpenFEC rate limit reached; retry after ${error.retryAt.toISOString()}`
            : error.message,
        completedAt: new Date(),
        duration: Date.now() - startTime,
      },
    });

    throw error;
  } finally {
    await releaseSyncLease('fec-full', leaseToken);
  }
}

/** The civicAPI ballot sync. Never throws: the ballot is refreshed again on the next run. */
async function runBallotJob(trigger: string): Promise<void> {
  console.log(`\n🗳️  Ballot sync (${trigger})`);
  try {
    await runBallotSync({ apply: true });
  } catch (error) {
    if (error instanceof SyncAlreadyRunningError) console.log('🗳️  Ballot sync skipped: another run holds the lease');
    else console.error('❌ Ballot sync failed:', error instanceof Error ? error.message : error);
  }
}

/** Run a full sync to completion (cron and CLI). */
export async function runScheduledSync(): Promise<void> {
  await executeSync(await claimSyncLease());
}

/**
 * Initialize and start the scheduler
 */
export function initializeScheduler(): void {
  // Stale-data and database-size alerts (specs/014-monitoring): every 30 minutes, and 5 minutes after boot.
  scheduleStaleDataCheck(prisma, readMonitoringConfig().staleData);

  // Validate cron expression
  const cronExpression = '0 2 * * 0,2,4'; // Every Sunday, Tuesday, Thursday at 2:00 AM

  if (env.FEC_API_KEY && !cron.validate(cronExpression)) {
    console.error('❌ Invalid cron expression:', cronExpression);
    return;
  }

  if (env.FEC_API_KEY) {
    // Schedule the job only when FEC access is configured.
    cron.schedule(
      cronExpression,
      async () => {
        console.log('\n⏰ Scheduled FEC sync triggered');
        try {
          await runScheduledSync();
        } catch (error) {
          console.error('❌ Scheduled sync failed:', error);
        }
      },
      {
        timezone: 'America/New_York', // Adjust to your timezone
      }
    );

    console.log('⏰ FEC Data Sync Scheduler initialized');
    console.log(`📅 Schedule: Every Sunday, Tuesday, Thursday at 2:00 AM EST\n`);

    // Outside spending changes daily close to an election (24/48-hour notices),
    // so it runs every day, apart from the main sync and under its own lease.
    cron.schedule(
      '0 5 * * *',
      async () => {
        console.log('\n⏰ Scheduled outside spending sync triggered');
        try {
          await runScheduleESync(SYNC_CONFIG.cycle);
        } catch (error) {
          console.error('❌ Scheduled outside spending sync failed:', error instanceof Error ? error.message : error);
        }
      },
      { timezone: 'America/New_York' },
    );
    console.log('💸 Outside spending sync: daily at 5:00 AM ET\n');
  } else {
    console.log('FEC sync scheduler disabled: FEC_API_KEY is not configured');
  }

  // Ideology scores change slowly (PRD calls for monthly refresh). Run on the
  // 1st of each month, independently of the FEC sync. Isolated and idempotent —
  // a failure here (e.g. blocked egress) is logged and never affects FEC syncs.
  const ideologyCron = '0 3 1 * *'; // 1st of the month, 3:00 AM
  if (cron.validate(ideologyCron)) {
    cron.schedule(
      ideologyCron,
      async () => {
        console.log('\n⏰ Scheduled ideology sync triggered');
        try {
          await syncIdeologyScores();
        } catch (error) {
          console.error('❌ Scheduled ideology sync failed:', error);
        }
      },
      { timezone: 'America/New_York' }
    );
    console.log('🧭 Ideology Sync Scheduler initialized');
    console.log(`📅 Schedule: 1st of each month at 3:00 AM EST\n`);
  }

  // FRED economic indicators: after the 8:30 AM BLS and BEA releases, and again
  // after the afternoon updates for rates, oil, and mortgages.
  if (env.FRED_API_KEY && env.ECON_INDICATORS_ENABLED) {
    cron.schedule(
      '15 9,18 * * *',
      async () => {
        console.log('\n⏰ Scheduled FRED sync triggered');
        try {
          const stats = await runFredSync();
          console.log(`📈 FRED sync ${stats.status}: ${stats.failures} series failed`);
        } catch (error) {
          if (error instanceof SyncAlreadyRunningError) console.log('📈 FRED sync skipped: another run holds the lease');
          else console.error('❌ Scheduled FRED sync failed:', error instanceof Error ? error.message : error);
        }
      },
      { timezone: 'America/New_York' },
    );
    console.log('📈 FRED sync: daily at 9:15 AM and 6:15 PM ET\n');
  } else {
    console.log('FRED sync scheduler disabled: FRED_API_KEY is not set or ECON_INDICATORS_ENABLED is off');
  }

  // EIA weekly fuel prices: published Monday afternoon (Tuesday after a holiday). Tuesday and
  // Wednesday mornings catch both. One run shortly after boot fills an empty table, retries a failed
  // run, or makes up a missed Tuesday; it is skipped when the last run wrote every series in the past
  // six days, because the prices are weekly and the app restarts far more often than that.
  if (env.EIA_API_KEY && env.COST_OF_LIVING_ENABLED) {
    const runFuel = async (why: 'scheduled' | 'after boot') => {
      try {
        const { fuelSyncIsCurrent, fuelSyncLine, runFuelSync } = await import('../services/fuel/run-fuel-sync.js');
        if (why === 'after boot' && await fuelSyncIsCurrent(6 * 24 * 3600 * 1000)) {
          console.log('⛽ Fuel sync (after boot) skipped: the last run wrote every series this week');
          return;
        }
        const stats = await runFuelSync();
        console.log(fuelSyncLine(why, stats));
      } catch (error) {
        if (error instanceof SyncAlreadyRunningError) console.log('⛽ Fuel sync skipped: another run holds the lease');
        else console.error('❌ Fuel sync failed:', error instanceof Error ? error.message : error);
      }
    };
    cron.schedule('20 9 * * 2,3', () => runFuel('scheduled'), { timezone: 'America/New_York' });
    setTimeout(() => void runFuel('after boot'), 3 * 60 * 1000).unref();
    console.log('⛽ Fuel sync: Tuesday and Wednesday at 9:20 AM ET, and 3 minutes after boot\n');
  } else {
    console.log('Fuel sync scheduler disabled: EIA_API_KEY is not set or COST_OF_LIVING_ENABLED is off');
  }

  // Census state imports for the tariff exposure score: the year's total, which only changes when
  // Census revises it, so monthly (the 12th, after the trade release) and after boot unless the
  // last run wrote every state within the week (a run is about 200 requests; Testing restarts often).
  if (env.CENSUS_API_KEY && env.COST_OF_LIVING_ENABLED) {
    const runTrade = async (why: 'scheduled' | 'after boot') => {
      try {
        const { runTradeSync, tradeSyncIsCurrent } = await import('../services/tariff/run-trade-sync.js');
        if (why === 'after boot' && await tradeSyncIsCurrent(7 * 24 * 3600 * 1000)) {
          console.log('🚢 Census imports sync (after boot) skipped: the last run wrote every state this week');
          return;
        }
        const stats = await runTradeSync();
        const failed = stats.failed.length ? `, ${stats.failed.length} failed (first ${stats.failed[0]})` : '';
        console.log(`🚢 Census imports sync (${why}) ${stats.status}: ${stats.year}, ${stats.states} states, ${stats.requests} requests${failed}${stats.error ? ` (${stats.error})` : ''}`);
      } catch (error) {
        if (error instanceof SyncAlreadyRunningError) console.log('🚢 Census imports sync skipped: another run holds the lease');
        else console.error('❌ Census imports sync failed:', error instanceof Error ? error.message : error);
      }
    };
    cron.schedule('30 10 12 * *', () => runTrade('scheduled'), { timezone: 'America/New_York' });
    setTimeout(() => void runTrade('after boot'), 4 * 60 * 1000).unref();
    console.log('🚢 Census imports sync: the 12th of each month at 10:30 AM ET, and 4 minutes after boot\n');
  }

  // How each 2026 Kalshi race market settled (#136): daily at 11:10 AM ET, and 6 minutes after boot.
  if (env.KALSHI_SETTLEMENTS_ENABLED) {
    const runSettlements = async (why: string) => {
      try {
        const { runSettlementSync } = await import('../services/kalshi/run-settlements.js');
        if (!(await runSettlementSync())) console.log(`🏁 Kalshi settlements (${why}) skipped: another run holds the lease`);
      } catch (error) {
        console.error(`❌ Kalshi settlements (${why}) failed:`, error instanceof Error ? error.message : error);
      }
    };
    cron.schedule('10 11 * * *', () => runSettlements('scheduled'), { timezone: 'America/New_York' });
    setTimeout(() => void runSettlements('after boot'), 6 * 60_000).unref();
    console.log('🏁 Kalshi settlements: daily at 11:10 AM ET, and 6 minutes after boot\n');
  }

  // Daily signal archive (F-50): the day's Kalshi prices and poll averages in signal_archive. Hourly from 12:05 PM to
  // 11:05 PM New York time; each run adds only what the day is missing, so a feed that was down at noon is filled in
  // later. After a deploy past noon, one run 8 minutes after boot, once the feed has connected.
  if (env.SIGNAL_ARCHIVE_ENABLED) {
    const runArchive = async (why: string) => {
      try {
        const { archiveLine, runDailySignalArchive } = await import('../services/signal-archive/run-signal-archive.js');
        console.log(archiveLine(why, await runDailySignalArchive()));
      } catch (error) {
        console.error(`❌ Signal archive (${why}) failed:`, error instanceof Error ? error.message : error);
      }
    };
    cron.schedule('5 12-23 * * *', () => runArchive('scheduled'), { timezone: 'America/New_York' });
    setTimeout(() => {
      void import('../services/signal-archive/archive.js').then(({ newYorkHour }) => {
        if (newYorkHour(new Date()) >= 12) void runArchive('after boot');
      });
    }, 8 * 60_000).unref();
    console.log('🗄️  Signal archive: hourly from 12:05 to 11:05 PM ET, and 8 minutes after boot when past noon ET\n');
  }

  // General election ballot from civicAPI: every 6 hours, and once shortly after boot so a
  // deploy picks it up without waiting.
  if (env.BALLOT_SYNC_ENABLED) {
    cron.schedule('40 */6 * * *', () => runBallotJob('scheduled'), { timezone: 'America/New_York' });
    setTimeout(() => void runBallotJob('startup'), 2 * 60_000).unref();
    console.log('🗳️  Ballot sync: every 6 hours at 40 past, and 2 minutes after boot\n');
  } else {
    console.log('Ballot sync scheduler disabled: BALLOT_SYNC_ENABLED is off');
  }

  // VoteHub polls: every 3 hours, since pollsters release through the day before the election.
  if (env.POLLS_ENABLED && env.POLLS_DATABASE_URL) {
    cron.schedule(
      '20 */3 * * *',
      async () => {
        console.log('\n⏰ Scheduled poll sync triggered');
        try {
          const stats = await runPollSync();
          console.log(`🗳️  Poll sync ${stats.status}: ${stats.inserted} new, ${stats.updated} changed, ${stats.needsReview} waiting for review`);
        } catch (error) {
          if (error instanceof SyncAlreadyRunningError) console.log('🗳️  Poll sync skipped: another run holds the lease');
          else console.error('❌ Scheduled poll sync failed:', error instanceof Error ? error.message : error);
        }
      },
      { timezone: 'America/New_York' },
    );
    console.log('🗳️  Poll sync: every 3 hours at 20 past\n');
  } else {
    console.log('Poll sync scheduler disabled: POLLS_DATABASE_URL is not set or POLLS_ENABLED is off');
  }

  // Top political stories of the past 24 hours. In production a cron-news service
  // runs `node dist/scripts/sync-news.js`; this in-process copy is for Testing.
  const newsProblem = newsConfigProblem();
  if (env.NEWS_ENABLED && env.NEWS_SCHEDULER_IN_PROCESS && !newsProblem && cron.validate(env.NEWS_SYNC_CRON)) {
    cron.schedule(
      env.NEWS_SYNC_CRON,
      async () => {
        console.log('\n⏰ Scheduled news sync triggered');
        try {
          const stats = await runNewsSync();
          console.log(`📰 News sync ${stats.status}: ${stats.stories} stories, $${stats.costUsd.toFixed(4)}${stats.reason ? ` (${stats.reason})` : ''}`);
        } catch (error) {
          if (error instanceof SyncAlreadyRunningError) console.log('📰 News sync skipped: another run holds the lease');
          else console.error('❌ Scheduled news sync failed:', error instanceof Error ? error.message : error);
        }
      },
      { timezone: 'America/New_York' },
    );
    console.log('📰 News sync: in process, at the times in NEWS_SYNC_CRON (ET)\n');
  } else if (env.NEWS_ENABLED && env.NEWS_SCHEDULER_IN_PROCESS) {
    console.log(`News sync scheduler disabled: ${newsProblem ?? 'NEWS_SYNC_CRON is not a valid cron expression'}`);
  }

  // News about the 2028 race: once a day. Never at boot, since each run spends Apify credit and the app restarts often.
  if (env.NEWS_2028_ENABLED) {
    const problem = electionNewsProblem();
    if (problem) console.log(`2028 news scheduler disabled: ${problem}`);
    else {
      cron.schedule(
        env.NEWS_2028_SYNC_CRON,
        async () => {
          console.log('\n⏰ Scheduled 2028 news run triggered');
          try {
            const stats = await runElectionNews();
            console.log(`📰 2028 news run ${stats.status}: ${stats.newArticles} new of ${stats.usable} articles, $${stats.costUsd.toFixed(4)}${stats.reason ? ` (${stats.reason})` : ''}`);
          } catch (error) {
            if (error instanceof SyncAlreadyRunningError) console.log('📰 2028 news run skipped: another run holds the lease');
            else console.error('❌ Scheduled 2028 news run failed:', withoutSecrets(error instanceof Error ? error.message : String(error)));
          }
        },
        { timezone: 'America/New_York' },
      );
      console.log('📰 2028 news: at the times in NEWS_2028_SYNC_CRON (ET)\n');
    }
  }
}

/**
 * Manual trigger (callable from API). Resolves once the lease is held and the
 * sync has started; the run itself continues in the background because a full
 * sync takes far longer than any HTTP request may stay open.
 */
export async function triggerManualSync(): Promise<void> {
  if (!env.FEC_API_KEY) throw new Error('FEC_API_KEY is not configured; FEC sync is unavailable');
  console.log('\n🔧 Manual sync triggered via API');
  const leaseToken = await claimSyncLease();
  void executeSync(leaseToken).catch((error) => {
    console.error('❌ Manual sync failed:', error);
  });
}
