import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { candidateService } from '../services/candidate.service.js';
import { electionService } from '../services/election.service.js';
import { financeService } from '../services/finance.service.js';
import { isFecFatalError } from '../config/fec-client.js';
import { createHash, randomBytes } from 'crypto';
import {
  acquireSyncLease,
  recoverStaleSyncLogs,
  releaseSyncLease,
} from '../services/sync-lock.service.js';
import { auditChange } from '../services/admin-audit.js';
import { claimLoginAttempt, clearLoginFailures } from '../services/login-throttle.service.js';
import { passwordMatches } from '../services/passwords.js';
import { logSignIn } from '../services/sign-in-log.js';

console.log('🔐 Admin authentication configured: Database-based authentication');

const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
// An unused session ends sooner, so a copied token or a dashboard left open is no use for the rest of the day.
const ADMIN_SESSION_IDLE_MS = 60 * 60 * 1000;

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Middleware to verify admin authentication
 */
export async function verifyAdminAuth(req: Request, res: Response, next: Function) {
  const authToken = req.headers['x-admin-key'] as string;

  if (!authToken) {
    res.status(401).json({ error: 'Unauthorized', message: 'No authentication token provided' });
    return;
  }

  try {
    const tokenHash = hashSessionToken(authToken);
    const session = await prisma.adminSession.findUnique({
      where: { tokenHash },
      include: { adminUser: true },
    });

    if (!session || session.expiresAt.getTime() < Date.now() || session.lastUsedAt.getTime() < Date.now() - ADMIN_SESSION_IDLE_MS) {
      if (session) {
        await prisma.adminSession.delete({ where: { id: session.id } });
      }
      res.status(401).json({ error: 'Unauthorized', message: 'Session expired or invalid' });
      return;
    }

    if (!session.adminUser.isActive) {
      await prisma.adminSession.delete({ where: { id: session.id } });
      res.status(401).json({ error: 'Unauthorized', message: 'User not found or inactive' });
      return;
    }

    await prisma.adminSession.update({
      where: { id: session.id },
      data: { lastUsedAt: new Date() },
    });
    // Routes that record who did something (poll reviews) read this.
    res.locals.adminUsername = session.adminUser.username;
    await auditChange(req, res, { adminUserId: session.adminUserId, username: session.adminUser.username, sessionId: session.id });
    next();
  } catch (error) {
    console.error('Error verifying admin session:', error);
    res.status(500).json({ error: 'Authentication service unavailable' });
  }
}

export class AdminController {
  /**
   * POST /api/admin/verify
   * Verify admin credentials and create session
   */
  async verifyPassword(req: Request, res: Response): Promise<void> {
    const { username, password } = req.body ?? {};

    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password ||
        username.includes('\0') || username.length > 200 || password.length > 1024) {
      console.log('🔍 Login failed: Missing username or password');
      res.status(400).json({ error: 'Username and password required' });
      return;
    }

    try {
      const attempt = await claimLoginAttempt(prisma, 'admin', username, req.ip);
      if (!attempt.allowed) {
        logSignIn('admin_sign_in', 'refused', { address: req.ip });
        res.set('Retry-After', String(attempt.retryAfterSeconds));
        res.status(429).json({ error: `Too many login attempts. Try again in ${attempt.retryAfterSeconds} seconds.` });
        return;
      }

      // Find admin user by username
      const adminUser = await prisma.adminUser.findUnique({
        where: { username }
      });

      // Checked even without an active account, so the time taken doesn't show whether one exists.
      const isValidPassword = await passwordMatches(password, adminUser?.isActive ? adminUser.passwordHash : null);

      if (!adminUser || !isValidPassword) {
        // What was typed is never logged: people type passwords into the username box.
        logSignIn('admin_sign_in', 'failed', { accountId: adminUser?.id, address: req.ip, failures: attempt.failures });
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      await clearLoginFailures(prisma, 'admin', username, req.ip);

      const sessionToken = randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_MS);

      // Opportunistically remove expired sessions, then store only the token hash.
      await prisma.$transaction([
        prisma.adminSession.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
        prisma.adminSession.create({
          data: {
            tokenHash: hashSessionToken(sessionToken),
            adminUserId: adminUser.id,
            expiresAt,
          },
        }),
      ]);

      // Update last login
      await prisma.adminUser.update({
        where: { id: adminUser.id },
        data: { lastLoginAt: new Date() }
      });

      logSignIn('admin_sign_in', 'ok', { accountId: adminUser.id, address: req.ip });

      res.json({
        success: true,
        message: 'Authentication successful',
        token: sessionToken,
        expiresAt: expiresAt.toISOString()
      });
    } catch (error: any) {
      console.error('Error during login:', error);
      res.status(500).json({ error: 'Authentication failed' });
    }
  }

  /**
   * POST /api/admin/logout
   * Invalidate the current session
   */
  async logout(req: Request, res: Response): Promise<void> {
    const authToken = req.headers['x-admin-key'] as string;
    try {
      if (authToken) {
        await prisma.adminSession.deleteMany({
          where: { tokenHash: hashSessionToken(authToken) },
        });
      }
      res.json({ message: 'Logged out successfully' });
    } catch (error) {
      console.error('Error during admin logout:', error);
      res.status(500).json({ error: 'Logout failed' });
    }
  }

  /**
   * GET /api/admin/stats
   * Get database statistics
   */
  async getStats(req: Request, res: Response): Promise<void> {
    try {
      const [
        candidateCount,
        electionCount,
        committeeCount,
        stateCount,
        lastSyncLog,
      ] = await Promise.all([
        prisma.candidate.count(),
        prisma.election.count(),
        prisma.committee.count(),
        prisma.candidate.groupBy({
          by: ['state'],
          _count: true,
        }),
        prisma.syncLog.findFirst({
          where: { status: 'completed' },
          orderBy: { completedAt: 'desc' },
        }),
      ]);

      res.json({
        candidates: candidateCount,
        elections: electionCount,
        committees: committeeCount,
        statesWithCandidates: stateCount.length,
        lastSync: lastSyncLog ? {
          type: lastSyncLog.syncType,
          completedAt: lastSyncLog.completedAt,
          recordsProcessed: lastSyncLog.recordsProcessed,
          duration: lastSyncLog.duration,
        } : null,
      });
    } catch (error: any) {
      console.error('Error getting admin stats:', error);
      res.status(500).json({ error: 'Failed to get stats', message: error.message });
    }
  }

  /**
   * GET /api/admin/sync-status
   * Get sync status and recent logs
   */
  async getSyncStatus(req: Request, res: Response): Promise<void> {
    try {
      // Get recent sync logs
      const recentLogs = await prisma.syncLog.findMany({
        orderBy: { startedAt: 'desc' },
        take: 10,
      });

      // Check if there's a currently running sync
      const runningSync = await prisma.syncLog.findFirst({
        where: { status: { in: ['started', 'running'] } },
        orderBy: { startedAt: 'desc' },
      });

      res.json({
        isRunning: !!runningSync,
        currentSync: runningSync ? {
          id: runningSync.id,
          type: runningSync.syncType,
          status: runningSync.status,
          startedAt: runningSync.startedAt,
          recordsProcessed: runningSync.recordsProcessed,
        } : null,
        recentLogs: recentLogs.map(log => ({
          id: log.id,
          type: log.syncType,
          status: log.status,
          startedAt: log.startedAt,
          completedAt: log.completedAt,
          recordsProcessed: log.recordsProcessed,
          recordsErrors: log.recordsErrors,
          duration: log.duration,
          errorMessage: log.errorMessage,
        })),
      });
    } catch (error: any) {
      console.error('Error getting sync status:', error);
      res.status(500).json({ error: 'Failed to get sync status', message: error.message });
    }
  }

  /**
   * POST /api/admin/sync
   * Trigger a full FEC data sync
   */
  async triggerSync(req: Request, res: Response): Promise<void> {
    let leaseToken: string | null = null;
    try {
      await recoverStaleSyncLogs();

      // Check if a sync is already running
      const runningSync = await prisma.syncLog.findFirst({
        where: { status: { in: ['started', 'running'] } },
      });

      if (runningSync) {
        res.status(409).json({
          error: 'Sync already in progress',
          syncId: runningSync.id,
          startedAt: runningSync.startedAt,
        });
        return;
      }

      leaseToken = await acquireSyncLease('fec-full');
      if (!leaseToken) {
        res.status(409).json({ error: 'Sync already in progress' });
        return;
      }

      // Create a new sync log entry
      const syncLog = await prisma.syncLog.create({
        data: {
          syncType: 'full',
          status: 'started',
          metadata: { triggeredBy: 'admin', triggeredAt: new Date().toISOString() },
        },
      });

      // Start sync in background (don't await)
      this.runSyncInBackground(syncLog.id, leaseToken);
      leaseToken = null; // Background task now owns lease cleanup.

      res.status(202).json({
        message: 'Sync started',
        syncId: syncLog.id,
        status: 'started',
      });
    } catch (error: any) {
      if (leaseToken) await releaseSyncLease('fec-full', leaseToken);
      console.error('Error triggering sync:', error);
      res.status(500).json({ error: 'Failed to start sync', message: error.message });
    }
  }

  /**
   * Run sync in background
   */
  private async runSyncInBackground(syncLogId: string, leaseToken: string): Promise<void> {
    const startTime = Date.now();
    let recordsProcessed = 0;
    let recordsErrors = 0;

    try {
      // Update status to running
      await prisma.syncLog.update({
        where: { id: syncLogId },
        data: { status: 'running' },
      });

      // All 50 states
      const states = [
        'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
        'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
        'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
        'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
        'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
      ];

      // Sync candidates for each state
      for (const state of states) {
        for (const office of ['S', 'H']) {
          try {
            const result = await candidateService.syncCandidates({
              state,
              office,
              cycle: 2026,
              maxPages: 3,
            });
            recordsProcessed += result.synced;
            recordsErrors += result.errors;

            // Update progress
            await prisma.syncLog.update({
              where: { id: syncLogId },
              data: { recordsProcessed, recordsErrors },
            });
          } catch (error: any) {
            if (isFecFatalError(error)) throw error;
            console.error(`Error syncing ${state} ${office}:`, error.message);
            recordsErrors++;
          }
        }
      }

      // Committees and detailed totals for every funded candidate, in bulk.
      const committees = await candidateService.syncHouseSenateCommittees(2026);
      const finances = await financeService.syncDetailedTotalsBulk(2026, committees.committees);
      recordsProcessed += committees.synced + finances.synced;
      recordsErrors += committees.errors + finances.errors;
      await prisma.syncLog.update({
        where: { id: syncLogId },
        data: { recordsProcessed, recordsErrors },
      });

      // Refresh a bounded batch of itemized finance data.
      try {
        const itemized = await financeService.syncItemizedBatch(2026);
        recordsProcessed += itemized.receiptsSynced + itemized.disbursementsSynced;
        recordsErrors += itemized.errors;
      } catch (error: any) {
        if (isFecFatalError(error)) throw error;
        console.error('Error syncing itemized finance data:', error.message);
        recordsErrors++;
      }

      // Generate elections
      try {
        const electionResult = await electionService.generateElections(2026);
        recordsProcessed += electionResult.electionsCreated + electionResult.candidateLinksCreated;
      } catch (error: any) {
        console.error('Error generating elections:', error.message);
        recordsErrors++;
      }

      // Mark as completed
      const duration = Date.now() - startTime;
      await prisma.syncLog.update({
        where: { id: syncLogId },
        data: {
          status: 'completed',
          completedAt: new Date(),
          recordsProcessed,
          recordsErrors,
          duration,
        },
      });

      console.log(`✅ Admin-triggered sync completed in ${(duration / 1000 / 60).toFixed(2)} minutes`);
    } catch (error: any) {
      // Mark as failed
      await prisma.syncLog.update({
        where: { id: syncLogId },
        data: {
          status: 'failed',
          completedAt: new Date(),
          recordsProcessed,
          recordsErrors,
          errorMessage: error.message,
          duration: Date.now() - startTime,
        },
      });

      console.error('❌ Admin-triggered sync failed:', error.message);
    } finally {
      await releaseSyncLease('fec-full', leaseToken);
    }
  }

  /**
   * POST /api/admin/generate-elections
   * Trigger election generation
   */
  async triggerGenerateElections(req: Request, res: Response): Promise<void> {
    try {
      const { cycle = 2026 } = req.query;
      const cycleNum = typeof cycle === 'string' ? parseInt(cycle) : 2026;

      const result = await electionService.generateElections(cycleNum);

      res.json({
        message: 'Elections generated successfully',
        cycle: cycleNum,
        ...result,
      });
    } catch (error: any) {
      console.error('Error generating elections:', error);
      res.status(500).json({ error: 'Failed to generate elections', message: error.message });
    }
  }
}

export const adminController = new AdminController();
