import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';

const COST = 10;
const MIN_LENGTH = 16;
// bcrypt ignores everything after this, so a longer password would be weaker than it looks.
const MAX_BYTES = 72;

/** Hash of a password nobody has, compared when there is no account so that answer takes as long as a wrong password. */
const noAccountHash = bcrypt.hash(randomBytes(32).toString('hex'), COST);

/** Whether the password is right. Pass null when there is no active account: always false, after the same work. */
export async function passwordMatches(password: string, hash: string | null): Promise<boolean> {
  const matches = await bcrypt.compare(password, hash ?? await noAccountHash);
  return hash !== null && matches;
}

/** Why a password can't be used for a new admin or researcher account, or null when it can. */
export function passwordProblem(password: string | undefined): string | null {
  if (!password || password.length < MIN_LENGTH) return `must be set and contain at least ${MIN_LENGTH} characters`;
  if (Buffer.byteLength(password) > MAX_BYTES) return `must be at most ${MAX_BYTES} bytes: bcrypt ignores the rest`;
  return null;
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}
