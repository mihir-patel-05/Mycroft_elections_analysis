import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { costOfLiving, FuelNotLoadedError, type CostOfLivingResponse } from '../services/fuel/fuel-read.js';
import { STATE_REGION } from '../services/fuel/fuel-catalog.js';
import { tariffExposure, type ExposureResponse } from '../services/tariff/exposure.js';
import { LoadCache } from '../utils/load-cache.js';
import { cache } from '../utils/v1-http.js';

const router = Router();
const answers = new LoadCache<CostOfLivingResponse>({ ttlMs: 15 * 60 * 1000 });
const exposure = new LoadCache<ExposureResponse>({ ttlMs: 60 * 60 * 1000 });

export const costOfLivingQuery = z.object({
  state: z.preprocess(
    (value) => (typeof value === 'string' && value ? value.toUpperCase() : undefined),
    z.string().refine((code) => code in STATE_REGION, 'state must be a state postal code or DC').optional(),
  ),
});

/**
 * GET /api/cost-of-living?state=MI
 * The state's weekly gasoline and diesel prices (its own EIA series, or its region's, labelled),
 * the gap to the U.S., fixed-window changes, and two years of history. Facts about a place,
 * never a prediction or explanation of how it votes.
 */
router.get('/', cache('standard'), async (req, res) => {
  if (!env.COST_OF_LIVING_ENABLED) return res.status(404).json({ error: 'Cost of living is turned off' });
  const parsed = costOfLivingQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid query' });
  const state = parsed.data.state ?? null;
  try {
    return res.json(await answers.get(state ?? 'US', () => costOfLiving(prisma, state)));
  } catch (error) {
    if (error instanceof FuelNotLoadedError) return res.status(503).json({ error: error.message, code: 'NOT_LOADED' });
    console.error('[cost-of-living] Read failed:', error instanceof Error ? error.message : error);
    return res.status(503).json({ error: 'Cost of living data is unavailable' });
  }
});

/**
 * GET /api/cost-of-living/tariff-exposure
 * The tariff exposure score for the 50 states and DC, with each of its four measures, their
 * percentiles and periods, and the method. Exposure, not a measured cost. Cached one hour.
 */
router.get('/tariff-exposure', cache('stable'), async (_req, res) => {
  if (!env.COST_OF_LIVING_ENABLED) return res.status(404).json({ error: 'Cost of living is turned off' });
  try {
    return res.json(await exposure.get('all', () => tariffExposure(prisma)));
  } catch (error) {
    console.error('[tariff-exposure] Read failed:', error instanceof Error ? error.message : error);
    return res.status(503).json({ error: 'Tariff exposure is unavailable' });
  }
});

export default router;
