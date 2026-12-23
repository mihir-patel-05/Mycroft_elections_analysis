import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { rateLimitKey } from '../utils/client-key.js';

/**
 * Paths under /api that are answered from memory, so a crowd on election night costs little more than one visitor. They
 * don't use up the public allowance, and have a much higher one of their own:
 * - `/v1/...`: election results, history, replay, the scorecard, the 2028 field and news.
 * - `/prediction-markets/kalshi/stream`: the live price stream, one long-lived connection per tab. A tab reconnecting
 *   after a redeploy should not spend its allowance.
 * - `/live-streams`: the network video list, read every 2 minutes.
 * - `/war-room/flags`: the War Room's runtime off switches, read every minute.
 */
const CACHED = [/^\/v1(\/|$)/i, /^\/prediction-markets\/kalshi\/stream\/?$/i, /^\/live-streams(\/|$)/i, /^\/war-room\/flags\/?$/i];
const ADMIN = /^\/admin(\/|$)/i;

export type ApiLimit = 'admin' | 'cached' | 'public';

/** The one limit a request counts against. `path` is relative to the /api mount. No path is without one. */
export function apiLimitFor(path: string): ApiLimit {
  if (ADMIN.test(path)) return 'admin';
  return CACHED.some((pattern) => pattern.test(path)) ? 'cached' : 'public';
}

/**
 * Mounted once on /api. Choosing by the path the router itself sees, and not by a mount per limit, means a path written
 * in an unusual way can't fall between two limits.
 */
export function apiRateLimits(max: Record<ApiLimit, number>) {
  const limit = (windowMs: number, most: number) => rateLimit({
    windowMs,
    max: most,
    keyGenerator: rateLimitKey,
    message: 'Too many requests from this IP, please try again later.',
    standardHeaders: true,
    legacyHeaders: false,
  });
  const limits = {
    admin: limit(15 * 60_000, max.admin),
    // A minute, so a burst is stopped early and a busy office that does reach the limit is back within a minute.
    cached: limit(60_000, max.cached),
    public: limit(15 * 60_000, max.public),
  };
  return (req: Request, res: Response, next: NextFunction) => limits[apiLimitFor(req.path)](req, res, next);
}
