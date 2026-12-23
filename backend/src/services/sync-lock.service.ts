import { randomUUID } from 'crypto';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../config/database.js';

// A full sync can run for hours, so its lease is short and renewed while the process lives. After a crash the
// next run can start within this time.
const RENEWED_LEASE_MS = 15 * 60 * 1000;
const RENEW_EVERY_MS = 3 * 60 * 1000;
const STALE_SYNC_MS = 12 * 60 * 60 * 1000;

/** Sync logs written only while a lease is held: with no live lease, one still open belongs to a dead process. */
const LEASED_LOGS: Record<string, string> = { 'fec-full': 'full', 'fec-schedule-e': 'outside-spending' };

/** The leases this process holds, by token, so a shutdown can give them back. */
const held = new Map<string, { name: string; db: PrismaClient; timer?: NodeJS.Timeout }>();

export class SyncAlreadyRunningError extends Error {
  constructor() {
    super('A full data sync is already running');
    this.name = 'SyncAlreadyRunningError';
  }
}

/** Mark abandoned process-local work as failed so it cannot block operations forever. */
export async function recoverStaleSyncLogs(db: PrismaClient = prisma): Promise<number> {
  const now = new Date();
  const live = await db.syncLease.findMany({ where: { name: { in: Object.keys(LEASED_LOGS) }, expiresAt: { gt: now } }, select: { name: true } });
  const dead = Object.keys(LEASED_LOGS).filter((name) => !live.some((lease) => lease.name === name));
  const result = await db.syncLog.updateMany({
    where: {
      status: { in: ['started', 'running'] },
      OR: [
        { startedAt: { lt: new Date(now.getTime() - STALE_SYNC_MS) } },
        // Started before we looked, so never one that took the lease since.
        { syncType: { in: dead.map((name) => LEASED_LOGS[name]) }, startedAt: { lt: now } },
      ],
    },
    data: {
      status: 'failed',
      completedAt: now,
      errorMessage: 'Automatically failed after the sync lease expired.',
    },
  });
  return result.count;
}

/**
 * Atomically acquire a cross-process PostgreSQL lease. The conditional conflict
 * update ensures only one scheduler or admin process can own a named job.
 *
 * With `leaseMs` the lease lasts that long. Without it the lease is short and renewed until it is released.
 */
export async function acquireSyncLease(
  name = 'fec-full',
  leaseMs?: number,
  db: PrismaClient = prisma,
): Promise<string | null> {
  const token = randomUUID();
  const expiresAt = new Date(Date.now() + (leaseMs ?? RENEWED_LEASE_MS));

  // Prisma stores times in UTC, so they are compared in UTC whatever the server's own time zone.
  const rows = await db.$queryRaw<Array<{ token: string }>>`
    INSERT INTO "sync_leases" ("name", "token", "expires_at", "created_at", "updated_at")
    VALUES (${name}, ${token}, ${expiresAt}::timestamptz AT TIME ZONE 'UTC', NOW() AT TIME ZONE 'UTC', NOW() AT TIME ZONE 'UTC')
    ON CONFLICT ("name") DO UPDATE
      SET "token" = EXCLUDED."token",
          "expires_at" = EXCLUDED."expires_at",
          "updated_at" = EXCLUDED."updated_at"
      WHERE "sync_leases"."expires_at" < NOW() AT TIME ZONE 'UTC'
    RETURNING "token"
  `;

  if (rows[0]?.token !== token) return null;
  held.set(token, { name, db, timer: leaseMs === undefined ? setInterval(() => void renew(name, token, db), RENEW_EVERY_MS).unref() : undefined });
  return token;
}

/** Push the lease's end back. A failed try is not the end of the lease: several more come before it runs out. */
export async function renew(name: string, token: string, db: PrismaClient): Promise<void> {
  try {
    const { count } = await db.syncLease.updateMany({ where: { name, token }, data: { expiresAt: new Date(Date.now() + RENEWED_LEASE_MS) } });
    // Released while this was in flight, or renewed.
    if (count > 0 || !held.has(token)) return;
    console.error(`❌ The ${name} sync lease was taken by another run`);
    forget(token);
  } catch (error) {
    console.warn(`⚠️  Could not renew the ${name} sync lease:`, error instanceof Error ? error.message : error);
  }
}

function forget(token: string): void {
  clearInterval(held.get(token)?.timer);
  held.delete(token);
}

/**
 * For shutdown: give back every lease this process holds and close the logs of the syncs it cuts off, so the next
 * process can start them at once. Never throws.
 */
export async function releaseHeldSyncLeases(): Promise<void> {
  for (const [token, { name, db }] of [...held]) {
    try {
      if (LEASED_LOGS[name]) {
        await db.syncLog.updateMany({
          where: { syncType: LEASED_LOGS[name], status: { in: ['started', 'running'] } },
          data: { status: 'failed', completedAt: new Date(), errorMessage: 'Stopped when the server shut down.' },
        });
      }
      await releaseSyncLease(name, token, db);
    } catch (error) {
      console.warn(`⚠️  Could not release the ${name} sync lease:`, error instanceof Error ? error.message : error);
    }
  }
}

export async function releaseSyncLease(name: string, token: string, db: PrismaClient = prisma): Promise<void> {
  forget(token);
  await db.syncLease.deleteMany({ where: { name, token } });
}
