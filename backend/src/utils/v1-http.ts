import { createHash } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Shared answers for the read-only /api/v1 routes added in Phase 2 (past results, comparison, replay, scorecard),
 * and the `Cache-Control` policies every API route uses (Phase 1 step 1.2).
 *
 * The loader runs at most once per `ttlMs` for a key, however many browsers ask. Every answer carries an ETag that
 * ignores `generatedAt`, and a public `Cache-Control`, so a browser or the CDN can keep it.
 */
export const V1_CONTRACT_VERSION = '1.0.0';

/**
 * Every public GET names one of these, so a browser, and later Cloudflare (Phase 3), can answer it without asking
 * `api`. `max-age` is for browsers, `s-maxage` for the CDN, which can be purged; `stale-while-revalidate` lets either
 * answer at once while it fetches a fresh copy. Anything else gets `no-store` (see `cacheDefaults`).
 */
export const CACHE_POLICIES = {
  /** Numbers that move by the second: results while they are counted, Kalshi prices. */
  live: 'public, max-age=10, s-maxage=10, stale-while-revalidate=20',
  /** Changes within a minute or when an admin flips a switch: early vote, War Room flags, live coverage. */
  short: 'public, max-age=30, s-maxage=30, stale-while-revalidate=60',
  /** The default for public reads synced every few hours: candidates, polls, news, market history, 2026 results. */
  standard: 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
  /** Changes when a file is loaded or once a year: past elections, census demographics, tariff exposure. */
  stable: 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
  /** Per-user, admin, sign-in, health checks and every error: never kept by a browser or a CDN. */
  private: 'no-store',
  /** A Server-Sent Events stream: never kept, and never compressed or buffered by a proxy. */
  stream: 'no-cache, no-store, no-transform',
} as const;

export type CachePolicy = keyof typeof CACHE_POLICIES;

/** A route's cache middleware, tagged with its policy so a test can read every route's policy from the router. */
export type CacheMiddleware = RequestHandler & { cachePolicy: CachePolicy };

export function setCache(res: Response, policy: CachePolicy) {
  return res.set('Cache-Control', CACHE_POLICIES[policy]);
}

/** `router.get('/path', cache('standard'), handler)`. A handler may still choose another policy with `setCache`. */
export function cache(policy: CachePolicy): CacheMiddleware {
  const middleware = ((_req: Request, res: Response, next: NextFunction) => {
    setCache(res, policy);
    next();
  }) as CacheMiddleware;
  middleware.cachePolicy = policy;
  return middleware;
}

/**
 * Mounted first, for every request: `no-store` unless a route says otherwise, and `no-store` on every 4xx and 5xx
 * whatever the route set, so a CDN never keeps an error, a refusal or a rate-limit answer.
 */
export function cacheDefaults(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', CACHE_POLICIES.private);
  const writeHead = res.writeHead;
  res.writeHead = function (this: Response, statusCode: number, ...rest: unknown[]) {
    if (statusCode >= 400) this.setHeader('Cache-Control', CACHE_POLICIES.private);
    return (writeHead as (...args: unknown[]) => Response).call(this, statusCode, ...rest);
  } as Response['writeHead'];
  next();
}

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
const answers = new Map<string, { at: number; promise: Promise<{ text: string; etag: string } | null> }>();

export function clearV1Cache() {
  answers.clear();
}

/** The body as text and its ETag, so a large answer is turned into JSON once per `ttlMs` and not once per request. */
function read(key: string, ttlMs: number, load: () => Promise<unknown>, now: number) {
  const hit = answers.get(key);
  if (hit && now - hit.at < ttlMs) return hit.promise;
  const promise = load().then((body) => {
    if (body === null || body === undefined) return null;
    const stable = JSON.stringify(body, (name, value) => (name === 'generatedAt' ? undefined : value));
    return { text: JSON.stringify(body), etag: `"${createHash('sha256').update(stable).digest('hex')}"` };
  });
  if (answers.size >= MAX_KEYS) answers.clear();
  answers.set(key, { at: now, promise });
  // A failed read is not kept, so the next request tries again.
  promise.catch(() => {
    if (answers.get(key)?.promise === promise) answers.delete(key);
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
