import compression from 'compression';
import { Router, type Request, type Response } from 'express';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { getPollsDb } from '../config/polls-database.js';
import type { OfficeCode } from '../features/replay/contracts.js';
import type { ReadConfig } from '../features/replay/load.js';
import { getCount, getReplay, getReplayPrices, getReplayRace, none, onlyThisNight, REPLAY_YEAR, YEARS_WITHOUT_NIGHT } from '../features/replay/replay.js';
import { DEFAULT_CUTOFF, EARLIEST_CUTOFF, getScorecard } from '../features/replay/scorecard-read.js';
import { parseRaceKey } from '../services/kalshi/history.js';
import { knownStateCode } from '../services/kalshi/shared.js';
import { AnswerStore, cache, respondV1 } from '../utils/v1-http.js';

/**
 * The election-night replay, how the count came in, and the signal scorecard under /api/v1 (#138):
 * /replay/:year and /scorecard/:year. The contract is in docs/plans/phase-2-contracts.md.
 */
const router = Router();
router.use(['/replay', '/scorecard'], compression());

// The night is over: only a finals pass or a certification changes an answer.
const TTL_MS = 10 * 60_000;
const POLICY = 'standard';
/**
 * These answers are the slowest to build. The scorecard takes any hour in October or later as its cut-off, about 800 of
 * them. The four the site offers are kept with the replay; the others have a store of their own that builds one at a
 * time, so asking for many hours never holds up what the site shows.
 */
const answers = new AnswerStore();
const otherCutoffs = new AnswerStore({ maxLoads: 1 });
const SITE_CUTOFFS = new Set([DEFAULT_CUTOFF, ...['2026-11-02T23:00:00Z', '2026-10-27T22:00:00Z', '2026-10-20T22:00:00Z'].map((iso) => Date.parse(iso) / 1000)]);
const RACE_CODE = /^[A-Z]{2}-(SEN|\d{2})$/;

const config = (): ReadConfig => ({ enabledProviderKeys: env.RESULTS_PROVIDER_ENABLED_IDS, showTestData: env.CIVICAPI_ACCEPT_TEST_DATA });
const bad = (res: Response, error: string) => res.status(400).json({ error });
const text = (value: unknown) => (value === undefined ? null : typeof value === 'string' ? value : '');

/** Answers for the year we hold. Other election years say why there is nothing, and any other year is a 404. */
function answer(req: Request, res: Response, key: string, load: () => Promise<unknown>, { missing = 'Not found', otherYears = onlyThisNight, store = answers } = {}) {
  const year = /^\d{4}$/.test(req.params.year) ? Number(req.params.year) : 0;
  const options = { ttlMs: TTL_MS, cache: POLICY, missing, store } as const;
  if (year === REPLAY_YEAR) return respondV1(req, res, { ...options, key, load });
  if (YEARS_WITHOUT_NIGHT.has(year)) return respondV1(req, res, { ...options, key: otherYears, load: async () => none(otherYears) });
  return res.status(404).json({ error: 'No such election year' });
}

router.get('/replay/:year', cache(POLICY), (req, res) => answer(req, res, 'replay', () => getReplay(prisma, config())));

router.get('/replay/:year/prices', cache(POLICY), (req, res) => answer(req, res, 'replay-prices', () => getReplayPrices(prisma, config())));

router.get('/replay/:year/races/:code', cache(POLICY), (req, res) => {
  const code = req.params.code.toUpperCase();
  if (!RACE_CODE.test(code)) return bad(res, 'A race is a state and a district (NH-01), or a state and SEN (NH-SEN)');
  if (!parseRaceKey(code)) return res.status(404).json({ error: 'No such race' });
  return answer(req, res, `replay-race:${code}`, () => getReplayRace(prisma, config(), code), { missing: 'No such race' });
});

router.get('/replay/:year/count', cache(POLICY), (req, res) => {
  const office = text(req.query.office);
  if (office !== 'senate' && office !== 'house') return bad(res, 'office is senate or house');
  const asked = text(req.query.state);
  const state = asked === null ? null : knownStateCode(asked.toUpperCase());
  if (asked !== null && !state) return bad(res, 'state is a two-letter state code');
  return answer(req, res, `replay-count:${office}:${state ?? 'all'}`, () => getCount(prisma, config(), office as OfficeCode, state));
});

router.get('/scorecard/:year', cache(POLICY), (req, res) => {
  const asked = text(req.query.cutoff);
  const at = asked === null ? DEFAULT_CUTOFF : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(asked) ? Date.parse(asked) / 1000 : NaN;
  // Prices are hourly, so a cut-off is too.
  const cutoff = Math.floor(at / 3600) * 3600;
  if (!(cutoff >= EARLIEST_CUTOFF && at <= DEFAULT_CUTOFF)) return bad(res, 'cutoff is a time from 2026-10-01T04:00:00Z to 2026-11-03T23:00:00Z');
  return answer(req, res, `scorecard:${cutoff}`, () => getScorecard(prisma, env.POLLS_ENABLED ? getPollsDb() : null, config(), { cutoff }), {
    otherYears: `We only scored the signals for ${REPLAY_YEAR}.`,
    store: SITE_CUTOFFS.has(cutoff) ? answers : otherCutoffs,
  });
});

export default router;
