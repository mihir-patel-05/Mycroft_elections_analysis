import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { clientKey } from '../utils/client-key.js';

/**
 * Different addresses with a wrong password, within an hour, before an account name has to wait. Fewer never make anyone
 * else wait: each of them is held to 10 failures in 15 minutes by the routes.
 */
const MANY_ADDRESSES = 10;
/** How the wait grows: 5 s, 10 s, 20 s, up to 5 minutes. */
const FIRST_WAIT_SECONDS = 5;
const MAX_WAIT_SECONDS = 300;
/** Failures are forgotten after an hour without an attempt. */
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** How long the address of a good sign-in is remembered. */
const KNOWN_FOR_MS = 180 * DAY_MS;
/** Time to sign in from anywhere after a password reset. */
const OPEN_AFTER_RESET_MS = 15 * 60_000;

export type LoginArea = 'admin' | 'researcher';
export type LoginAttempt = { allowed: true; failures: number } | { allowed: false; retryAfterSeconds: number };

/** Only a hash is stored: people type passwords into the username box. */
const keyFor = (area: LoginArea, name: string) => createHash('sha256').update(`${area}:${name}`).digest('hex');
/** The routes refuse a name with a NUL. If one got here it could share this key, so the row must also name the address. */
const knownKeyFor = (area: LoginArea, name: string, address: string) => keyFor(area, `${name}\0${address}`);

/**
 * Counts one attempt before the password is checked, so guesses sent at the same time can't all slip through, and says
 * whether to check it. `clearLoginFailures` takes the count back after a good sign-in.
 *
 * The wait is for guesses spread over many addresses. It never applies where a good sign-in came from before, or just
 * after a password reset, so an owner always has a way in. A refused attempt doesn't make it longer. Names with no
 * account are treated the same as real ones.
 */
export async function claimLoginAttempt(
  db: PrismaClient, area: LoginArea, name: string, ip: string | undefined, now = new Date(),
): Promise<LoginAttempt> {
  const key = keyFor(area, name);
  const address = clientKey(ip);
  // Only a good sign-in fills in knownAddress; a row made by a wrong password never counts.
  const knownRow = await db.loginThrottle.findUnique({ where: { key: knownKeyFor(area, name, address) } });
  const known = knownRow?.knownAddress === address;
  const hourAgo = new Date(now.getTime() - HOUR_MS);
  const addresses = Prisma.sql`(CASE
    WHEN t."addresses_since" < ${hourAgo}::timestamptz THEN ARRAY[${address}::text]
    WHEN ${address}::text = ANY(t."failed_addresses") OR cardinality(t."failed_addresses") >= ${MANY_ADDRESSES}::int THEN t."failed_addresses"
    ELSE array_append(t."failed_addresses", ${address}::text)
  END)`;
  const rows = await db.$queryRaw<Array<{ failures: number }>>`
    INSERT INTO "login_throttles" AS t ("key", "failures", "failed_addresses", "addresses_since", "updated_at")
    VALUES (${key}, 1, ARRAY[${address}::text], ${now}::timestamptz, ${now}::timestamptz)
    ON CONFLICT ("key") DO UPDATE SET
      "failures" = CASE WHEN t."updated_at" < ${hourAgo}::timestamptz THEN 1 ELSE t."failures" + 1 END,
      "failed_addresses" = ${addresses},
      "addresses_since" = CASE WHEN t."addresses_since" < ${hourAgo}::timestamptz THEN ${now}::timestamptz ELSE t."addresses_since" END,
      "blocked_until" = CASE
        WHEN cardinality(${addresses}) < ${MANY_ADDRESSES}::int THEN NULL
        ELSE ${now}::timestamptz + make_interval(secs => LEAST(${MAX_WAIT_SECONDS}::int, ${FIRST_WAIT_SECONDS}::int * power(2, LEAST(t."failures" + 1 - ${MANY_ADDRESSES}::int, 20))))
      END,
      "updated_at" = ${now}::timestamptz
      WHERE t."blocked_until" IS NULL OR t."blocked_until" <= ${now}::timestamptz OR t."open_until" > ${now}::timestamptz OR ${known}::boolean
    RETURNING "failures"
  `;
  if (rows.length === 0) {
    const row = await db.loginThrottle.findUnique({ where: { key } });
    const wait = row?.blockedUntil ? Math.ceil((row.blockedUntil.getTime() - now.getTime()) / 1000) : 1;
    return { allowed: false, retryAfterSeconds: Math.max(1, wait) };
  }
  if (rows[0].failures === 1) {
    await db.loginThrottle.deleteMany({
      where: { OR: [
        { knownAddress: null, updatedAt: { lt: new Date(now.getTime() - DAY_MS) } },
        { updatedAt: { lt: new Date(now.getTime() - KNOWN_FOR_MS) } },
      ] },
    });
  }
  return { allowed: true, failures: rows[0].failures };
}

/**
 * After a good sign-in, which also makes its address a known one, or a password reset (no address), which lets the owner
 * sign in from anywhere for a while. The next attempts start from zero.
 */
export async function clearLoginFailures(db: PrismaClient, area: LoginArea, name: string, ip?: string, now = new Date()): Promise<void> {
  const save = (key: string, data: Omit<Prisma.LoginThrottleCreateInput, 'key' | 'updatedAt'>) => {
    const row = { ...data, updatedAt: now };
    return db.loginThrottle.upsert({ where: { key }, create: { key, ...row }, update: row });
  };
  await save(keyFor(area, name), {
    failures: 0, blockedUntil: null, failedAddresses: [], addressesSince: now,
    ...(ip ? {} : { openUntil: new Date(now.getTime() + OPEN_AFTER_RESET_MS) }),
  });
  if (ip) await save(knownKeyFor(area, name, clientKey(ip)), { knownAddress: clientKey(ip) });
}
