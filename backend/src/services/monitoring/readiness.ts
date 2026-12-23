/**
 * The database part of /api/health/ready (specs/014-monitoring FR-6). A query that hangs, as it can while Postgres
 * restarts or its volume is full, counts as down after `timeoutMs`, so an uptime check sees a 503 instead of a timeout.
 */
import { safeErrorText } from '../../utils/safe-error.js';

export interface Queryable {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
}

export type DatabaseCheck = { ok: true } | { ok: false; reason: string };

export const READINESS_TIMEOUT_MS = 5000;

export async function checkDatabase(db: Queryable, timeoutMs = READINESS_TIMEOUT_MS): Promise<DatabaseCheck> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    await Promise.race([Promise.resolve(db.$queryRaw`SELECT 1`), timeout]);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: safeErrorText(error) };
  } finally {
    clearTimeout(timer);
  }
}
