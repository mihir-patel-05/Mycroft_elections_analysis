import { Request, Response, Router } from 'express';
import { candidateController } from '../controllers/candidate.controller.js';
import { candidateService } from '../services/candidate.service.js';
import { financeService } from '../services/finance.service.js';
import { prisma } from '../config/database.js';
import { triggerManualSync } from '../jobs/scheduler.js';
import { startScheduleESync } from '../services/outside-spending/run-schedule-e-sync.js';
import { verifySyncAuth } from '../middleware/sync-auth.js';
import { acquireSyncLease, releaseSyncLease, SyncAlreadyRunningError } from '../services/sync-lock.service.js';

const router = Router();

// These IDs become part of OpenFEC request paths, so accept only their real formats.
const FEC_CANDIDATE_ID = /^[HSP][0-9A-Z]{8}$/;
const FEC_COMMITTEE_ID = /^C\d{8}$/;

// All sync operations and their logs are operational endpoints. They must
// never become public merely because an environment variable is missing.
router.use(verifySyncAuth);

/** 100 rows a page, so 5,000 rows a call. The full sync covers more. */
const MAX_PAGES_PER_CALL = 50;

/**
 * Runs a small FEC sync under the full sync's lease, so two never share the FEC allowance or write the same rows at
 * once, and refuses a page count out of range.
 */
export const oneFecSync = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response): Promise<void> => {
  const maxPages: unknown = req.body?.maxPages;
  const pages = Number(maxPages);
  if (maxPages !== undefined && maxPages !== null && (!Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES_PER_CALL)) {
    res.status(400).json({ error: `maxPages must be a whole number from 1 to ${MAX_PAGES_PER_CALL}` });
    return;
  }
  let token: string | null;
  try {
    token = await acquireSyncLease('fec-full');
  } catch (error) {
    console.error('❌ Could not take the FEC sync lease:', error instanceof Error ? error.message : error);
    res.status(503).json({ error: 'The sync could not start' });
    return;
  }
  if (!token) {
    res.status(409).json({ error: 'Another FEC sync is already running' });
    return;
  }
  try {
    await handler(req, res);
  } finally {
    // The lease ends by itself if this fails.
    await releaseSyncLease('fec-full', token).catch((error) => console.warn('⚠️  Could not release the FEC sync lease:', error instanceof Error ? error.message : error));
  }
};

/**
 * POST /api/sync/full
 * Trigger a full sync of all candidates and their financial data (same as scheduler runs).
 * Protected by SYNC_API_KEY environment variable.
 * 
 * Usage: curl -X POST http://localhost:3001/api/sync/full -H "x-sync-key: YOUR_KEY"
 */
const runFullSync = async (_req: Request, res: Response) => {
  try {
    await triggerManualSync();

    res.status(202).json({
      message: 'Full sync started',
      note: 'A full sync runs for hours. Track it with GET /api/sync/status.',
    });
  } catch (error: any) {
    console.error('Error in full sync:', error);
    if (error instanceof SyncAlreadyRunningError) {
      res.status(409).json({ error: error.message });
      return;
    }
    res.status(500).json({ 
      error: 'Failed to start sync', 
      message: error.message 
    });
  }
};

router.post('/full', runFullSync);

/**
 * POST /api/sync/all
 * Legacy endpoint - redirects to /api/sync/full
 */
router.post('/all', runFullSync);

/**
 * POST /api/sync/outside-spending
 * Start one Schedule E (independent expenditures) run in the background.
 * Track it with GET /api/sync/status (sync type "outside-spending").
 */
router.post('/outside-spending', async (_req, res) => {
  try {
    const { done } = await startScheduleESync(2026);
    done.catch((error) => console.error('❌ Outside spending sync failed:', error instanceof Error ? error.message : error));
    res.status(202).json({ message: 'Outside spending sync started', note: 'Track it with GET /api/sync/status.' });
  } catch (error) {
    if (error instanceof SyncAlreadyRunningError) {
      res.status(409).json({ error: 'An outside spending sync is already running' });
      return;
    }
    res.status(503).json({ error: error instanceof Error ? error.message : 'Outside spending sync is unavailable' });
  }
});

// Sync candidates from FEC API
router.post('/candidates', oneFecSync((req, res) => candidateController.syncCandidates(req, res)));

// Sync committees for a specific candidate
router.post('/committees/:candidateId', oneFecSync(async (req, res) => {
  try {
    const { candidateId } = req.params;
    if (!FEC_CANDIDATE_ID.test(candidateId)) {
      res.status(400).json({ error: 'Invalid FEC candidate ID' });
      return;
    }
    const result = await candidateService.syncCandidateCommittees(candidateId);
    res.json({
      message: 'Committee sync completed',
      ...result,
    });
  } catch (error: any) {
    console.error('Error syncing committees:', error);
    res.status(500).json({ error: 'Failed to sync committees', message: error.message });
  }
}));

// Sync financial summary for a committee
router.post('/finances/:committeeId', oneFecSync(async (req, res) => {
  try {
    const { committeeId } = req.params;
    if (!FEC_COMMITTEE_ID.test(committeeId)) {
      res.status(400).json({ error: 'Invalid FEC committee ID' });
      return;
    }
    const { cycle } = req.body;
    const result = await financeService.syncFinancialSummary(
      committeeId,
      cycle ? parseInt(cycle) : undefined
    );
    res.json({
      message: 'Financial summary sync completed',
      ...result,
    });
  } catch (error: any) {
    console.error('Error syncing financial summary:', error);
    res.status(500).json({ error: 'Failed to sync financial summary', message: error.message });
  }
}));

// Sync receipts for a committee
router.post('/receipts/:committeeId', oneFecSync(async (req, res) => {
  try {
    const { committeeId } = req.params;
    if (!FEC_COMMITTEE_ID.test(committeeId)) {
      res.status(400).json({ error: 'Invalid FEC committee ID' });
      return;
    }
    const { twoYearTransactionPeriod, minDate, maxDate, maxPages } = req.body;

    const result = await financeService.syncReceipts({
      committeeId,
      twoYearTransactionPeriod: twoYearTransactionPeriod ? parseInt(twoYearTransactionPeriod) : undefined,
      minDate,
      maxDate,
      maxPages: maxPages ? parseInt(maxPages) : undefined,
    });

    res.json({
      message: 'Receipts sync completed',
      ...result,
    });
  } catch (error: any) {
    console.error('Error syncing receipts:', error);
    res.status(500).json({ error: 'Failed to sync receipts', message: error.message });
  }
}));

// Sync disbursements for a committee
router.post('/disbursements/:committeeId', oneFecSync(async (req, res) => {
  try {
    const { committeeId } = req.params;
    if (!FEC_COMMITTEE_ID.test(committeeId)) {
      res.status(400).json({ error: 'Invalid FEC committee ID' });
      return;
    }
    const { twoYearTransactionPeriod, minDate, maxDate, maxPages } = req.body;

    const result = await financeService.syncDisbursements({
      committeeId,
      twoYearTransactionPeriod: twoYearTransactionPeriod ? parseInt(twoYearTransactionPeriod) : undefined,
      minDate,
      maxDate,
      maxPages: maxPages ? parseInt(maxPages) : undefined,
    });

    res.json({
      message: 'Disbursements sync completed',
      ...result,
    });
  } catch (error: any) {
    console.error('Error syncing disbursements:', error);
    res.status(500).json({ error: 'Failed to sync disbursements', message: error.message });
  }
}));

/**
 * GET /api/sync/status
 * Get the status of recent sync jobs
 * 
 * Query params:
 *   - limit: Number of sync logs to return (default: 10)
 *   - syncType: Filter by sync type (candidates, finance, full, committees)
 */
router.get('/status', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit as string) || 10;
    const syncType = req.query.syncType as string;

    const syncLogs = await prisma.syncLog.findMany({
      where: syncType ? { syncType } : undefined,
      orderBy: { startedAt: 'desc' },
      take: limit,
      select: {
        id: true,
        syncType: true,
        status: true,
        recordsProcessed: true,
        recordsErrors: true,
        recordsSkipped: true,
        errorMessage: true,
        startedAt: true,
        completedAt: true,
        duration: true,
        metadata: true,
      },
    });

    // Get summary stats
    const totalSyncs = await prisma.syncLog.count();
    const completedSyncs = await prisma.syncLog.count({
      where: { status: 'completed' },
    });
    const failedSyncs = await prisma.syncLog.count({
      where: { status: 'failed' },
    });

    // Get last successful sync
    const lastSuccessfulSync = await prisma.syncLog.findFirst({
      where: { status: 'completed' },
      orderBy: { completedAt: 'desc' },
      select: {
        syncType: true,
        completedAt: true,
        recordsProcessed: true,
        duration: true,
      },
    });

    res.json({
      summary: {
        totalSyncs,
        completedSyncs,
        failedSyncs,
        lastSuccessfulSync,
      },
      recentSyncs: syncLogs,
    });
  } catch (error: any) {
    console.error('Error fetching sync status:', error);
    res.status(500).json({ 
      error: 'Failed to fetch sync status', 
      message: error.message 
    });
  }
});

/**
 * GET /api/sync/logs/:id
 * Get detailed information about a specific sync log
 */
router.get('/logs/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const syncLog = await prisma.syncLog.findUnique({
      where: { id },
    });

    if (!syncLog) {
      res.status(404).json({ error: 'Sync log not found' });
      return;
    }

    res.json(syncLog);
  } catch (error: any) {
    console.error('Error fetching sync log:', error);
    res.status(500).json({ 
      error: 'Failed to fetch sync log', 
      message: error.message 
    });
  }
});

export default router;
