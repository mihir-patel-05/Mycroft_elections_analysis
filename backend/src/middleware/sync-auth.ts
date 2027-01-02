import { timingSafeEqual } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { isPlaceholder } from '../config/placeholders.js';
import { logSignIn } from '../services/sign-in-log.js';
import { rateLimitKey } from '../utils/client-key.js';

const MIN_KEY_LENGTH = 32;
const expectedKey = env.SYNC_API_KEY;
const shortKey = expectedKey && !isPlaceholder(expectedKey) && expectedKey.length < MIN_KEY_LENGTH;
if (shortKey) {
  console.warn(`⚠️  SYNC_API_KEY is shorter than ${MIN_KEY_LENGTH} characters. Sync is disabled in production with a short key. Replace it with a random one (openssl rand -hex 32).`);
}

/** Wrong keys per address. Checked before the key, so an address that keeps guessing can't tell when it is right. */
const wrongKeyLimiter = rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  // Only a wrong key counts. The sync routes' own errors don't.
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
  skipSuccessfulRequests: true,
  message: { error: 'Too many requests with a wrong sync key. Please try again later.' },
});

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

/**
 * Protect operational sync routes with a dedicated service credential.
 * Missing configuration fails closed so a deployment can never accidentally
 * expose write-heavy FEC synchronization endpoints to the public internet.
 */
export function verifySyncAuth(req: Request, res: Response, next: NextFunction): void {
  // The example value is public, so it counts as no key at all.
  if (!expectedKey || isPlaceholder(expectedKey) || (shortKey && env.NODE_ENV === 'production')) {
    res.status(503).json({
      error: 'Sync API is not configured',
      message: 'Set SYNC_API_KEY before using synchronization endpoints.',
    });
    return;
  }

  void wrongKeyLimiter(req, res, (error?: unknown) => {
    if (error) {
      next(error);
      return;
    }
    const providedKey = req.header('x-sync-key');
    if (!providedKey || !safeEqual(providedKey, expectedKey)) {
      logSignIn('sync_key', 'failed', { address: req.ip });
      res.status(401).json({ error: 'Unauthorized', message: 'Invalid sync key' });
      return;
    }

    next();
  });
}
