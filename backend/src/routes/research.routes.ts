import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { researcherAuth, type ResearcherRequest } from '../controllers/researcher-auth.controller.js';
import { countyService } from '../services/county.service.js';
import { simulationService } from '../services/simulation.service.js';
import { rateLimitKey } from '../utils/client-key.js';
import { answerIfBusy } from '../utils/error-answers.js';
import { LoadCache } from '../utils/load-cache.js';
import { cycleNumber, cycleText, electionsQuery, queryProblem, stateText } from '../utils/query-params.js';
import { logError } from '../utils/safe-error.js';

const router = Router();

// Per address, and before the token is checked, so that check has a limit too. Researchers in one office share an address:
// this is ten of them at the full limit below. Whichever limit answers last sets the RateLimit headers.
router.use(rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 60 * 1000,
  max: 600,
  message: { error: 'Too many requests, please wait a minute and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
}));

router.use(researcherAuth);

// Per researcher, not per address. The simulator asks once each time a slider comes to rest.
router.use(rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req as ResearcherRequest).researcher!.id,
  message: { error: 'Too many requests, please wait a minute and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
}));

const racesQuery = electionsQuery.pick({ state: true, officeType: true, cycle: true });
const historyQuery = electionsQuery.pick({ officeType: true, cycle: true });
const raceParams = z.object({
  state: stateText,
  officeType: z.string().regex(/^[A-Za-z]{1,20}$/, 'Unknown office').transform((value) => value.toUpperCase()),
  district: z.string().regex(/^\w{1,10}$/, 'Unknown district').transform((value) => (value === 'AT_LARGE' ? '' : value)),
  cycle: cycleText,
});

type RaceRow = { state: string; officeType: string; district: string; cycle: number; _sum: { votes: number | null } };
// With no filter this adds up the whole county table, which changes only when a results file is imported.
const raceLists = new LoadCache<RaceRow[]>({ ttlMs: 10 * 60 * 1000, maxKeys: 200, maxConcurrent: 2 });

/**
 * GET /api/research/races
 * Params: state?, cycle?, officeType?
 * Lists distinct races that have county-level results available, with a baseline rollup.
 */
router.get('/races', async (req, res) => {
  const query = racesQuery.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: queryProblem(query.error) });
    return;
  }
  try {
    const { state, cycle } = query.data;
    const officeType = query.data.officeType?.toUpperCase();

    const rows = await raceLists.get(JSON.stringify([state, officeType, cycle]), async () => {
      const found = await prisma.countyResult.groupBy({
        by: ['state', 'officeType', 'district', 'cycle'],
        where: {
          ...(state ? { state } : {}),
          ...(officeType ? { officeType } : {}),
          ...(cycle ? { cycle } : {}),
        },
        _sum: { votes: true },
        orderBy: [{ state: 'asc' }, { officeType: 'asc' }, { district: 'asc' }, { cycle: 'desc' }],
      });
      return found;
    });

    res.json({
      races: rows.map(r => ({
        state: r.state,
        officeType: r.officeType,
        district: r.district || null,
        cycle: r.cycle,
        totalVotes: r._sum.votes ?? 0,
        key: `${r.state}-${r.officeType}-${r.district || 'AT_LARGE'}-${r.cycle}`,
      })),
    });
  } catch (err: any) {
    if (answerIfBusy(res, err)) return;
    logError('[research] /races error', err);
    res.status(500).json({ error: 'Failed to list races' });
  }
});

/**
 * GET /api/research/races/:state/:officeType/:district/:cycle
 * Detailed county breakdown for a specific race.
 * Use district = "AT_LARGE" for Senate / single-district states.
 */
router.get('/races/:state/:officeType/:district/:cycle', async (req, res) => {
  const params = raceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: queryProblem(params.error) });
    return;
  }
  try {
    const { state, officeType, district, cycle } = params.data;

    const counties = await countyService.getRaceBreakdown({
      state,
      officeType: officeType as 'HOUSE' | 'SENATE',
      district,
      cycle,
    });

    const totals = counties.reduce(
      (acc, c) => {
        acc.totalVotes += c.totalVotes;
        const dem = c.results.find(r => r.party === 'DEMOCRAT');
        const rep = c.results.find(r => r.party === 'REPUBLICAN');
        acc.demVotes += dem?.votes ?? 0;
        acc.repVotes += rep?.votes ?? 0;
        return acc;
      },
      { totalVotes: 0, demVotes: 0, repVotes: 0 },
    );

    res.json({
      race: { state, officeType, district: district || null, cycle },
      counties,
      rollup: {
        totalVotes: totals.totalVotes,
        demPct: totals.totalVotes ? (totals.demVotes / totals.totalVotes) * 100 : 0,
        repPct: totals.totalVotes ? (totals.repVotes / totals.totalVotes) * 100 : 0,
      },
    });
  } catch (err: any) {
    logError('[research] /races/:key error', err);
    res.status(500).json({ error: 'Failed to fetch race detail' });
  }
});

/**
 * GET /api/research/counties/:fips/history
 */
router.get('/counties/:fips/history', async (req, res) => {
  const query = historyQuery.safeParse(req.query);
  if (!query.success || !/^\d{5}$/.test(req.params.fips)) {
    res.status(400).json({ error: query.success ? 'Give a 5-digit county code' : queryProblem(query.error) });
    return;
  }
  try {
    const rows = await countyService.getCountyHistory(req.params.fips, query.data.officeType?.toUpperCase(), query.data.cycle);
    res.json({ fips: req.params.fips, results: rows });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch county history' });
  }
});

const swingSchema = z.object({ D: z.number(), R: z.number() });
const simulateSchema = z.object({
  baselineCycle: cycleNumber,
  state: stateText.optional(),
  officeType: z.enum(['HOUSE', 'SENATE']).optional(),
  swings: z.object({
    statewide: swingSchema.optional(),
    // More than there are House and Senate races in a cycle.
    perRace: z.record(z.string(), swingSchema).refine((races) => Object.keys(races).length <= 600, 'Too many races').optional(),
  }),
});

/**
 * POST /api/research/simulate
 */
router.post('/simulate', async (req, res) => {
  const parsed = simulateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid simulation request', issues: parsed.error.issues });
    return;
  }
  try {
    const result = await simulationService.simulate(parsed.data);
    res.json(result);
  } catch (err: any) {
    if (answerIfBusy(res, err)) return;
    logError('[research] /simulate error', err);
    res.status(500).json({ error: 'Simulation failed' });
  }
});

export default router;
