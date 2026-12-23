import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { clientKey } from '../utils/client-key.js';

/** Attempts in a row before an account name has to wait, and how the wait grows: 5 s, 10 s, 20 s, up to 5 minutes. */
const FREE_ATTEMPTS = 5;
const FIRST_WAIT_SECONDS = 5;
const MAX_WAIT_SECONDS = 300;
/** Failures are forgotten after an hour without an attempt. */
const FORGET_AFTER_MS = 3_600_000;
const DELETE_AFTER_MS = 86_400_000;

export type LoginArea = 'admin' | 'researcher';
export type LoginAttempt = { allowed: true; failures: number } | { allowed: false; retryAfterSeconds: number };

/** Only a hash is stored: people type passwords into the username box. */
const keyFor = (area: LoginArea, name: string) => createHash('sha256').update(`${area}:${name}`).digest('hex');

/**
 * Counts one attempt before the password is checked, so guesses sent at the same time can't all slip through, and says
 * whether to check it. `clearLoginFailures` takes the count back after a good sign-in.
 *
 * A refused attempt doesn't make the wait longer, and the address of the last good sign-in never waits, so nobody can
 * lock an owner out by guessing wrong on purpose. Names with no account are treated the same as real ones.
 */
export async function claimLoginAttempt(
  db: PrismaClient, area: LoginArea, name: string, address: string | undefined, now = new Date(),
): Promise<LoginAttempt> {
  const key = keyFor(area, name);
  const staleBefore = new Date(now.getTime() - FORGET_AFTER_MS);
  const rows = await db.$queryRaw<Array<{ failures: number }>>`
    INSERT INTO "login_throttles" AS t ("key", "failures", "updated_at") VALUES (${key}, 1, ${now}::timestamptz)
    ON CONFLICT ("key") DO UPDATE SET
      "failures" = CASE WHEN t."updated_at" < ${staleBefore}::timestamptz THEN 1 ELSE t."failures" + 1 END,
      "blocked_until" = CASE
        WHEN t."updated_at" < ${staleBefore}::timestamptz OR t."failures" + 1 < ${FREE_ATTEMPTS}::int THEN NULL
        ELSE ${now}::timestamptz + make_interval(secs => LEAST(${MAX_WAIT_SECONDS}::int, ${FIRST_WAIT_SECONDS}::int * power(2, LEAST(t."failures" + 1 - ${FREE_ATTEMPTS}::int, 20))))
      END,
      "updated_at" = ${now}::timestamptz
      WHERE t."blocked_until" IS NULL OR t."blocked_until" <= ${now}::timestamptz OR t."known_address" = ${address ? clientKey(address) : null}::text
    RETURNING "failures"
  `;
  if (rows.length === 0) {
    const row = await db.loginThrottle.findUnique({ where: { key } });
    const wait = row?.blockedUntil ? Math.ceil((row.blockedUntil.getTime() - now.getTime()) / 1000) : 1;
    return { allowed: false, retryAfterSeconds: Math.max(1, wait) };
  }
  // Rows with an address belong to real accounts; the rest are mistyped or made-up names.
  if (rows[0].failures === 1) {
    await db.loginThrottle.deleteMany({ where: { knownAddress: null, updatedAt: { lt: new Date(now.getTime() - DELETE_AFTER_MS) } } });
  }
  return { allowed: true, failures: rows[0].failures };
}

/** After a good sign-in, or a password reset (no address): the next attempts start from zero. */
export async function clearLoginFailures(db: PrismaClient, area: LoginArea, name: string, address?: string, now = new Date()): Promise<void> {
  const cleared = { failures: 0, blockedUntil: null, updatedAt: now, ...(address ? { knownAddress: clientKey(address) } : {}) };
  await db.loginThrottle.upsert({ where: { key: keyFor(area, name) }, create: { key: keyFor(area, name), ...cleared }, update: cleared });
}
