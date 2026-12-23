import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { DistrictLookupError, districtLookupService } from '../services/district-lookup.service.js';
import { cache } from '../utils/v1-http.js';
import { rateLimitKey } from '../utils/client-key.js';

const router = Router();

// Each lookup is billed by Geocodio, so this is far stricter than the public API limit.
const lookupLimiter = rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many address lookups, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// The whole site shares one daily allowance (GEOCODIO_DAILY_LOOKUP_LIMIT, 1,000 addresses), so no single address on the
// internet may take more than a small part of it.
const dailyLookupLimiter = rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 24 * 60 * 60 * 1000,
  max: 60,
  message: { error: 'Too many address lookups today, please try again tomorrow.' },
  standardHeaders: false,
  legacyHeaders: false,
});

const lookupQuery = z.object({ address: z.string().trim().min(3).max(200) });

async function answer(input: unknown, res: Response) {
  const parsed = lookupQuery.safeParse(input);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide an address or ZIP code (3-200 characters)' });
    return;
  }

  try {
    res.json(await districtLookupService.lookupAddress(parsed.data.address));
  } catch (error) {
    if (error instanceof DistrictLookupError) {
      res.status(error.kind === 'unresolvable' ? 400 : 503).json({ error: error.message });
      return;
    }
    console.error('District lookup failed:', error instanceof Error ? error.message : error);
    res.status(503).json({ error: 'District lookup is unavailable' });
  }
}

/**
 * POST /api/districts/lookup { "address": "500 Congress Ave, Austin, TX" }
 * The 2026 congressional district(s) for an address or ZIP. A ZIP or partial
 * address can span districts; each comes with its share of the matched area.
 * The address is in the body because hosts and proxies often log full URLs.
 */
// The answer names someone's address: never kept by a browser or a shared cache.
router.post('/lookup', cache('private'), lookupLimiter, dailyLookupLimiter, (req, res) => answer(req.body, res));

/** GET /api/districts/lookup?address=...: the older form, kept while pages loaded before the change still use it. */
router.get('/lookup', cache('private'), lookupLimiter, dailyLookupLimiter, (req, res) => answer(req.query, res));

export default router;
