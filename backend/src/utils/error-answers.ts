import { randomUUID } from 'node:crypto';
import type { Response } from 'express';

/**
 * Answers 500 with a fixed sentence and a reference. The reason goes to the log beside the same reference: a database
 * or provider error can name hosts, tables and queries, and the caller may print the answer somewhere public.
 */
export function failWithReference(res: Response, sentence: string, error: unknown): void {
  const reference = randomUUID().slice(0, 8);
  console.error(`${sentence} [${reference}]:`, error instanceof Error ? error.message : error);
  res.status(500).json({ error: sentence, reference });
}

// Prisma's own errors, database constraints, addresses with a port, connection strings and file paths.
const INTERNAL = /prisma|postgres|invocation|constraint|database server|ECONN|ENOTFOUND|\b[\w-]+(?:\.[\w-]+)*:\d{2,5}\b|:\/\/|\/app\/|node_modules/i;

/** A stored job error for an operator to read: as written when it is plain ("OpenFEC rate limit reached"), else where to look. */
export function safeJobError(message: string | null): string | null {
  if (!message) return null;
  return INTERNAL.test(message) ? 'internal error; the reason is in the API log' : message.slice(0, 300);
}
