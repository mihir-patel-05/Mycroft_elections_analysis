import compression from 'compression';
import { Router, type Request, type Response } from 'express';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { dbBootstrapPayload } from '../features/election-results/read-model.js';
import { CURRENT_YEAR, results2026, type Results2026 } from '../features/history/results-2026.js';
import { compareAnswer, electionsAnswer, HistoryInputError, loadElections, parseCompare, parsePlaceId, placeAnswer, type HistoryDeps } from '../features/history/service.js';
import { placeExists } from '../features/history/places.js';
import { AnswerStore, cache, respondV1, setCache } from '../utils/v1-http.js';

/**
 * Past results and comparisons under /api/v1 (#137, #138): /elections, /compare and /places/:id.
 * The contract is in docs/plans/phase-2-contracts.md.
 */
const router = Router();
router.use(['/elections', '/compare', '/places'], compression());

/** Past elections change only when a file is loaded; 2026 changes as states finish and certify. */
const PAST = { ttlMs: 3_600_000, cache: 'stable' } as const;
const CURRENT = { ttlMs: 60_000, cache: 'standard' } as const;

/** Comparisons are kept for an hour and can be a megabyte each. Places are many and small. Neither pushes out the other. */
const comparisons = new AnswerStore({ maxBytes: 64 * 1024 * 1024 });
const places = new AnswerStore({ maxKeys: 4000 });
const NO_RESULTS = 'We have no results for this place.';

/** Keeps the newest answer for a minute, so asking for many pairs of elections reads each thing once. */
function kept<T>(load: () => Promise<T>): () => Promise<T> {
  let last: { at: number; promise: Promise<T> } | null = null;
  return () => {
    if (last && Date.now() - last.at < CURRENT.ttlMs) return last.promise;
    const entry = { at: Date.now(), promise: load() };
    last = entry;
    entry.promise.catch(() => {
      if (last === entry) last = null;
    });
    return entry.promise;
  };
}

async function read2026(includeUnits: boolean): Promise<Results2026 | null> {
  // With the dashboard off or on fixtures, /results/bootstrap has no real 2026 results either.
  if (!env.FEATURE_ELECTION_DASHBOARD || env.RESULTS_READ_SOURCE !== 'database') return null;
  const body = await dbBootstrapPayload(prisma, {
    mockEnabled: env.RESULTS_PROVIDER_MOCK_ENABLED,
    enabledProviderKeys: env.RESULTS_PROVIDER_ENABLED_IDS,
    staleAfterSeconds: env.RESULTS_STALE_AFTER_SECONDS,
    showTestData: env.CIVICAPI_ACCEPT_TEST_DATA,
  }, new Date(), { includeUnits });
  return body && results2026(body.data.results);
}

const withCounties = kept(() => read2026(true));
const withoutCounties = kept(() => read2026(false));
const deps: HistoryDeps = {
  db: prisma,
  current: ({ counties }) => (counties ? withCounties() : withoutCounties()),
  acsYear: env.CENSUS_ACS_YEAR,
};
const elections = kept(() => loadElections(deps));

/** Answers 400 with the reason for a request we can't answer, and 503 when the database can't be read. */
async function checked<T>(res: Response, check: () => T | Promise<T>): Promise<T | null> {
  try {
    return await check();
  } catch (error) {
    setCache(res, 'private');
    if (error instanceof HistoryInputError) res.status(400).json({ error: error.message });
    else {
      console.error('[v1] history request failed:', error instanceof Error ? error.message : error);
      res.status(503).json({ error: 'Temporarily unavailable' });
    }
    return null;
  }
}

router.get('/elections', cache(CURRENT.cache), (req, res) => respondV1(req, res, { key: 'elections', ...CURRENT, load: async () => electionsAnswer(await elections()) }));

// Stable when neither election is 2026, which respondV1 sets per request.
router.get('/compare', cache(CURRENT.cache), async (req: Request, res: Response) => {
  const request = await checked(res, async () => parseCompare(req.query, (await elections()).elections));
  if (!request) return;
  const { from, to, geography, state } = request;
  const lifetime = from.year === CURRENT_YEAR || to.year === CURRENT_YEAR ? CURRENT : PAST;
  await respondV1(req, res, { store: comparisons, key: `compare:${from.id}:${to.id}:${geography}:${state ?? 'all'}`, ...lifetime, load: () => compareAnswer(deps, request) });
});

router.get('/places/:id', cache(CURRENT.cache), async (req: Request<{ id: string }>, res: Response) => {
  const place = await checked(res, () => parsePlaceId(req.params.id));
  if (!place) return;
  if (!placeExists(place)) return void setCache(res, 'private').status(404).json({ error: NO_RESULTS });
  await respondV1(req, res, { store: places, key: `place:${place.id}`, ...CURRENT, load: async () => placeAnswer(deps, place, await elections()), missing: NO_RESULTS });
});

export default router;
