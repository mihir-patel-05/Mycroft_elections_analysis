import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';

/**
 * Shared answers for the read-only /api/v1 routes added in Phase 2 (past results, comparison, replay, scorecard).
 *
 * The loader runs at most once per `ttlMs` for a key, however many browsers ask. Every answer carries an ETag that
 * ignores `generatedAt`, and a public `Cache-Control`, so a browser or the CDN can keep it.
 */
export const V1_CONTRACT_VERSION = '1.0.0';

export interface SourceNote {
  name: string;
  url: string | null;
  /** When the newest number from this source was true, not when it was read. Null when unknown. */
  asOf: string | null;
  note?: string;
}

export interface V1Envelope<T> {
  data: T;
  meta: {
    contractVersion: string;
    generatedAt: string;
    sources: SourceNote[];
    limitations: string[];
    /** True when any number comes from a mock fixture or a provider's test data. The screen must say so. */
    isMockData: boolean;
  };
}

export function envelope<T>(data: T, meta: Partial<Omit<V1Envelope<T>['meta'], 'contractVersion' | 'generatedAt'>> = {}, now = new Date()): V1Envelope<T> {
  return {
    data,
    meta: { contractVersion: V1_CONTRACT_VERSION, generatedAt: now.toISOString(), sources: [], limitations: [], isMockData: false, ...meta },
  };
}

const MAX_KEYS = 500;
const cache = new Map<string, { at: number; promise: Promise<{ text: string; etag: string } | null> }>();

export function clearV1Cache() {
  cache.clear();
}

/** The body as text and its ETag, so a large answer is turned into JSON once per `ttlMs` and not once per request. */
function read(key: string, ttlMs: number, load: () => Promise<unknown>, now: number) {
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.promise;
  const promise = load().then((body) => {
    if (body === null || body === undefined) return null;
    const stable = JSON.stringify(body, (name, value) => (name === 'generatedAt' ? undefined : value));
    return { text: JSON.stringify(body), etag: `"${createHash('sha256').update(stable).digest('hex')}"` };
  });
  if (cache.size >= MAX_KEYS) cache.clear();
  cache.set(key, { at: now, promise });
  // A failed read is not kept, so the next request tries again.
  promise.catch(() => {
    if (cache.get(key)?.promise === promise) cache.delete(key);
  });
  return promise;
}

export interface V1ReadOptions {
  /** Unique per route and parameters. Build it from parsed parameters, never from the raw URL. */
  key: string;
  ttlMs: number;
  /** Seconds a browser or CDN may keep the answer. */
  maxAgeSeconds: number;
  /** Resolve null for "no such thing", which answers 404 with `missing`. */
  load: () => Promise<unknown>;
  missing?: string;
}

export async function respondV1(req: Request, res: Response, { key, ttlMs, maxAgeSeconds, load, missing = 'Not found' }: V1ReadOptions) {
  try {
    const answer = await read(key, ttlMs, load, Date.now());
    if (!answer) return res.status(404).json({ error: missing });
    res.set('ETag', answer.etag);
    res.set('Cache-Control', `public, max-age=${maxAgeSeconds}, stale-while-revalidate=${maxAgeSeconds}`);
    if (req.headers['if-none-match'] === answer.etag) return res.status(304).end();
    return res.type('application/json').send(answer.text);
  } catch (error) {
    console.error(`[v1] ${key} failed:`, error instanceof Error ? error.message : error);
    res.set('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Temporarily unavailable' });
  }
}
