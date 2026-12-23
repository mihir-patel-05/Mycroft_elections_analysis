import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { GoogleIdentity } from './google-id-token.js';

export type AccountsDb = Pick<PrismaClient, 'user' | 'userSession' | 'usedGoogleToken'>;
type Db = AccountsDb;

const DAY_MS = 86_400_000;
// last_used_at is for spotting stale sessions, not an audit trail: one write an hour is enough.
const TOUCH_EVERY_MS = 3_600_000;

/** Only this hash of a session token is stored, so a copy of the database can't be used to sign in. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Finds the account for this Google subject, or creates it on the first sign-in. Email and name follow Google's. */
export async function upsertGoogleUser(db: Db, identity: GoogleIdentity, now = new Date()) {
  return db.user.upsert({
    where: { googleSub: identity.sub },
    create: { googleSub: identity.sub, email: identity.email, name: identity.name, lastSignInAt: now },
    update: { email: identity.email, name: identity.name, lastSignInAt: now },
  });
}

// Google's ID tokens last an hour, and the verifier allows a day at most plus five minutes of clock skew.
const REMEMBER_TOKEN_MS = DAY_MS + 600_000;

/**
 * Whether this Google ID token is being used for the first time; from then on it is remembered until it can no longer be
 * valid. Hashes the signed part only: a signature can be written in more than one way and still pass.
 */
export async function claimGoogleToken(db: Db, idToken: string, now = new Date()): Promise<boolean> {
  const tokenHash = hashSessionToken(idToken.split('.').slice(0, 2).join('.'));
  await db.usedGoogleToken.deleteMany({ where: { expiresAt: { lt: now } } });
  const { count } = await db.usedGoogleToken.createMany({
    data: [{ tokenHash, expiresAt: new Date(now.getTime() + REMEMBER_TOKEN_MS) }], skipDuplicates: true,
  });
  return count === 1;
}

/**
 * Starts a session that ends `ttlDays` after now (it doesn't slide). Returns the token for the cookie; only its hash is
 * stored. Expired sessions are cleared on the way, as admin sign-in does.
 */
export async function createSession(db: Db, userId: string, ttlDays: number, now = new Date()) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + ttlDays * DAY_MS);
  await db.userSession.deleteMany({ where: { expiresAt: { lt: now } } });
  await db.userSession.create({ data: { tokenHash: hashSessionToken(token), userId, expiresAt, lastUsedAt: now } });
  return { token, expiresAt };
}

/** The signed-in user for a session token, or null when there is no such session or it has expired (and is deleted). */
export async function findSession(db: Db, token: string | undefined, now = new Date()) {
  if (!token) return null;
  const session = await db.userSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() <= now.getTime()) {
    await db.userSession.deleteMany({ where: { id: session.id } });
    return null;
  }
  if (now.getTime() - session.lastUsedAt.getTime() >= TOUCH_EVERY_MS) {
    await db.userSession.updateMany({ where: { id: session.id }, data: { lastUsedAt: now } });
  }
  return { user: session.user, expiresAt: session.expiresAt };
}

/** Ends a session. Safe to call for a token that has no session. */
export async function revokeSession(db: Db, token: string | undefined) {
  if (!token) return;
  await db.userSession.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
}

/** Ends every session of the user this token belongs to, on every device. False when the token has no live session. */
export async function revokeAllSessions(db: Db, token: string | undefined): Promise<boolean> {
  const session = await findSession(db, token);
  if (!session) return false;
  await db.userSession.deleteMany({ where: { userId: session.user.id } });
  return true;
}

/** Deletes the user this token belongs to, and with it their sessions. False when the token has no live session. */
export async function deleteAccount(db: Db, token: string | undefined): Promise<boolean> {
  const session = await findSession(db, token);
  if (!session) return false;
  await db.user.deleteMany({ where: { id: session.user.id } });
  return true;
}
