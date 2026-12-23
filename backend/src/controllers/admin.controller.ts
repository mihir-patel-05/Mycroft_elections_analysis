import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { triggerManualSync } from '../jobs/scheduler.js';
import { createHash, randomBytes } from 'crypto';
import { SyncAlreadyRunningError } from '../services/sync-lock.service.js';
import { failWithReference, safeJobError } from '../utils/error-answers.js';
import { answerGenerateElections } from './generate-elections.js';
import { auditChange } from '../services/admin-audit.js';
import { claimLoginAttempt, clearLoginFailures } from '../services/login-throttle.service.js';
import { passwordMatches } from '../services/passwords.js';
import { logSignIn } from '../services/sign-in-log.js';
import { logError } from '../utils/safe-error.js';

console.log('🔐 Admin authentication configured: Database-based authentication');

const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
// An unused session ends sooner, so a copied token or a dashboard left open is no use for the rest of the day.
const ADMIN_SESSION_IDLE_MS = 60 * 60 * 1000;
/** A full sync takes hours of the shared FEC allowance, so one can't be started again right after another. */
const SYNC_AGAIN_AFTER_MS = 60 * 60 * 1000;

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
        // deleteMany, because other requests sent at the same moment may have removed it already.
        await prisma.adminSession.deleteMany({ where: { id: session.id } });
      }
      res.status(401).json({ error: 'Unauthorized', message: 'Session expired or invalid' });
      return;
    }

    if (!session.adminUser.isActive) {
      await prisma.adminSession.deleteMany({ where: { id: session.id } });
      res.status(401).json({ error: 'Unauthorized', message: 'User not found or inactive' });
      return;
    }

    // The dashboard marks what it asks for by itself, so a page left open doesn't count as someone using it. Only a read
    // can be marked: a change is always someone's work. A marked read writes back a value that never changes, which
    // still checks that the session is there.
    const byItself = req.method === 'GET' && Boolean(req.headers['x-admin-background']);
    const { count } = await prisma.adminSession.updateMany({
      where: { id: session.id },
      data: byItself ? { expiresAt: session.expiresAt } : { lastUsedAt: new Date() },
    });
    // A sign-out or password reset ended it since it was read.
    if (count === 0) {
      res.status(401).json({ error: 'Unauthorized', message: 'Session expired or invalid' });
      return;
    }
    // Routes that record who did something (poll reviews) read this.
    res.locals.adminUsername = session.adminUser.username;
    await auditChange(req, res, { adminUserId: session.adminUserId, username: session.adminUser.username, sessionId: session.id });
    next();
  } catch (error) {
    logError('Error verifying admin session:', error);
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

      const sessionToken = randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_MS);

      // Opportunistically remove expired sessions, then store only the token hash.
      await prisma.adminSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      const signedIn = await prisma.$transaction(async (tx) => {
        // A password reset or removal may have finished since the password was checked. This also locks the row, so one
        // that comes next waits, and then ends this session too.
        const { count } = await tx.adminUser.updateMany({
          where: { id: adminUser.id, passwordHash: adminUser.passwordHash, isActive: true },
          data: { lastLoginAt: new Date() },
        });
        if (count === 0) return false;
        await tx.adminSession.create({
          data: { tokenHash: hashSessionToken(sessionToken), adminUserId: adminUser.id, expiresAt },
        });
        return true;
      });
      if (!signedIn) {
        logSignIn('admin_sign_in', 'failed', { accountId: adminUser.id, address: req.ip, failures: attempt.failures });
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      await clearLoginFailures(prisma, 'admin', username, req.ip);

      logSignIn('admin_sign_in', 'ok', { accountId: adminUser.id, address: req.ip });

      res.json({
        success: true,
        message: 'Authentication successful',
        token: sessionToken,
        expiresAt: expiresAt.toISOString()
      });
    } catch (error: any) {
      logError('Error during login:', error);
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
      logError('Error during admin logout:', error);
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
      failWithReference(res, 'Failed to get stats', error);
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
          errorMessage: safeJobError(log.errorMessage),
        })),
      });
    } catch (error: any) {
      failWithReference(res, 'Failed to get sync status', error);
    }
  }

  /**
   * POST /api/admin/sync
   * Start the same full FEC sync the schedule runs. It continues in the background.
   */
  async triggerSync(_req: Request, res: Response): Promise<void> {
    if (!env.FEC_API_KEY) {
      res.status(503).json({ error: 'The FEC sync is not set up: FEC_API_KEY is missing' });
      return;
    }
    try {
      const recent = await prisma.syncLog.findFirst({
        where: { syncType: 'full', status: 'completed', completedAt: { gt: new Date(Date.now() - SYNC_AGAIN_AFTER_MS) } },
      });
      if (recent) {
        res.status(409).json({ error: 'A full sync finished less than an hour ago. Try again later.' });
        return;
      }

      await triggerManualSync();
      res.status(202).json({ message: 'Sync started', status: 'started' });
    } catch (error) {
      if (error instanceof SyncAlreadyRunningError) {
        res.status(409).json({ error: 'Sync already in progress' });
        return;
      }
      failWithReference(res, 'Failed to start sync', error);
    }
  }

  /**
   * POST /api/admin/generate-elections
   * Trigger election generation
   */
  async triggerGenerateElections(req: Request, res: Response): Promise<void> {
    await answerGenerateElections(req, res);
  }
}

export const adminController = new AdminController();
