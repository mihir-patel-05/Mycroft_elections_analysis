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

/** An answer ready to send: a large one is turned into JSON and hashed once, not once per request. */
interface Answer { body: Buffer; etag: string }
interface Entry { at: number; promise: Promise<Answer | null>; bytes: number; loading: boolean }

export interface AnswerStoreOptions {
  maxKeys?: number;
  /** Of all answers together. */
  maxBytes?: number;
  /** Loads that may run at once. The others wait their turn, so many different questions can't take every database connection. */
  maxLoads?: number;
}

const MAX_WAITING_LOADS = 200;
/** A load that never ends gives up its turn after this long. */
const LOAD_TURN_MS = 30_000;

/** The ETag of a body, leaving out its `generatedAt` stamps, so unchanged data still revalidates. */
export function stableEtagFor(body: unknown) {
  const stable = JSON.stringify(body, (name, value) => (name === 'generatedAt' ? undefined : value));
  return `"${createHash('sha256').update(stable).digest('hex')}"`;
}

/**
 * Answers kept in memory. Each family of routes has a store of its own, so many different questions to one can't push
 * out another's answers. A full store drops its oldest answers, never one that is still loading.
 */
export class AnswerStore {
  private readonly entries = new Map<string, Entry>();
  private readonly waiting: Array<() => void> = [];
  private readonly maxKeys: number;
  private readonly maxBytes: number;
  private readonly maxLoads: number;
  private bytes = 0;
  private running = 0;

  constructor({ maxKeys = 500, maxBytes = 32 * 1024 * 1024, maxLoads = 4 }: AnswerStoreOptions = {}) {
    this.maxKeys = maxKeys;
    this.maxBytes = maxBytes;
    this.maxLoads = maxLoads;
  }

  clear() {
    this.entries.clear();
    this.bytes = 0;
  }

  /** The kept answer, or one from `load`, which runs at most once per `ttlMs` for a key. */
  read(key: string, ttlMs: number, load: () => Promise<unknown>, now = Date.now()): Promise<Answer | null> {
    const hit = this.entries.get(key);
    if (hit && now - hit.at < ttlMs) return hit.promise;
    if (hit) this.drop(key, hit);
    const promise = this.inTurn(load).then((body) => (body === null || body === undefined ? null : { body: Buffer.from(JSON.stringify(body)), etag: stableEtagFor(body) }));
    const entry: Entry = { at: now, promise, bytes: 0, loading: true };
    this.entries.set(key, entry);
    promise.then((answer) => {
      entry.loading = false;
      if (this.entries.get(key) !== entry) return;
      entry.bytes = answer?.body.length ?? 0;
      this.bytes += entry.bytes;
      this.trim(entry);
    }, () => {
      // A failed read is not kept, so the next request tries again.
      if (this.entries.get(key) === entry) this.drop(key, entry);
    });
    return promise;
  }

  private drop(key: string, entry: Entry) {
    this.entries.delete(key);
    this.bytes -= entry.bytes;
  }

  private trim(newest: Entry) {
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= this.maxKeys && this.bytes <= this.maxBytes) return;
      if (entry !== newest && !entry.loading) this.drop(key, entry);
    }
  }

  private async inTurn(load: () => Promise<unknown>): Promise<unknown> {
    if (this.running < this.maxLoads) this.running++;
    else {
      if (this.waiting.length >= MAX_WAITING_LOADS) throw new Error('too many reads are already waiting');
      // Whoever finishes hands over its turn, so `running` stays the same.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    };
    const timer = setTimeout(finish, LOAD_TURN_MS);
    timer.unref();
    try {
      return await load();
    } finally {
      clearTimeout(timer);
      finish();
    }
  }
}

const shared = new AnswerStore();

export function clearV1Cache() {
  shared.clear();
}

export interface V1ReadOptions {
  /** Unique per route and parameters. Build it from parsed parameters, never from the raw URL. */
  key: string;
  ttlMs: number;
  /** How long a browser or CDN may keep the answer. */
  cache: CachePolicy;
  /** Resolve null for "no such thing", which answers 404 with `missing`. */
  load: () => Promise<unknown>;
  missing?: string;
  /** The status for `missing`, 404 unless given. */
  missingStatus?: number;
  /** The route family's own store. */
  store?: AnswerStore;
}

export async function respondV1(req: Request, res: Response, { key, ttlMs, cache: policy, load, missing = 'Not found', missingStatus = 404, store = shared }: V1ReadOptions) {
  try {
    const answer = await store.read(key, ttlMs, load);
    if (!answer) return res.status(missingStatus).json({ error: missing });
    res.set('ETag', answer.etag);
    setCache(res, policy);
    if (req.headers['if-none-match'] === answer.etag) return res.status(304).end();
    return res.type('application/json').send(answer.body);
  } catch (error) {
    console.error(`[v1] ${key} failed:`, error instanceof Error ? error.message : error);
    setCache(res, 'private');
    return res.status(503).json({ error: 'Temporarily unavailable' });
  }
}
