import { createHash } from 'node:crypto';
import compression from 'compression';
import { Router, type Request, type Response } from 'express';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import {
  mockElectionResultsFixtures,
  mockPartialSenateResultsFixture,
} from '../features/election-results/fixtures.js';
import type { ResponseMetadata } from '../features/election-results/contracts.js';
import {
  dbBootstrapPayload,
  dbContestIds,
  dbCurrentResult,
  dbSourceStatusPayload,
  type ReadModelConfig,
} from '../features/election-results/read-model.js';
import { AnswerStore, cache, respondV1 } from '../utils/v1-http.js';

const router = Router();
const fromDatabase = () => env.RESULTS_READ_SOURCE === 'database';
const visible = () => env.FEATURE_ELECTION_DASHBOARD && (
  fromDatabase()
    ? env.RESULTS_PROVIDER_MOCK_ENABLED || env.RESULTS_PROVIDER_ENABLED_IDS.length > 0
    : env.RESULTS_PROVIDER_MOCK_ENABLED
);

const readModelConfig = (): ReadModelConfig => ({
  mockEnabled: env.RESULTS_PROVIDER_MOCK_ENABLED,
  enabledProviderKeys: env.RESULTS_PROVIDER_ENABLED_IDS,
  staleAfterSeconds: env.RESULTS_STALE_AFTER_SECONDS,
  showTestData: env.CIVICAPI_ACCEPT_TEST_DATA,
});

/**
 * Finished answers are kept for 10 seconds, so election-night traffic costs one read, and one pass of turning it into
 * JSON, per route every 10 seconds however many browsers poll. ETags still let browsers skip the body. One race's answers
 * have a store of their own, so asking for many races never pushes out the bootstrap everyone shares.
 */
export const RESULTS_CACHE_MS = 10_000;
const overview = new AnswerStore();
const contests = new AnswerStore({ maxKeys: 1000 });

/** The ids we can answer for, so a made-up one is a 404 from memory. */
let contestIds: { at: number; promise: Promise<Set<string>> } | null = null;
function knownContestIds(now = Date.now()): Promise<Set<string>> {
  if (contestIds && now - contestIds.at < RESULTS_CACHE_MS) return contestIds.promise;
  const read = { at: now, promise: dbContestIds(prisma, readModelConfig()) };
  contestIds = read;
  read.promise.catch(() => {
    if (contestIds === read) contestIds = null;
  });
  return read.promise;
}

export function clearResultsCache() {
  overview.clear();
  contests.clear();
  contestIds = null;
}

export function etagFor(body: unknown) {
  return `"${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`;
}

function respond(req: Request, res: Response, body: unknown, etag = etagFor(body)) {
  res.set('ETag', etag);
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  return res.json(body);
}

function metadata(request: ResponseMetadata['request'] = {}): ResponseMetadata {
  return {
    ...mockPartialSenateResultsFixture.meta,
    request,
    limitations: [
      'All results are fictional mock fixtures; no live election provider is connected.',
      'The state map is a temporary cartogram pending a selected Census geography vintage.',
    ],
  };
}

router.use((_req, res, next) => {
  if (!visible()) return res.status(404).json({ error: 'Not Found' });
  next();
});
// A bootstrap of every race is large and repetitive; it compresses about tenfold.
router.use(compression());

export function mockBootstrapPayload() {
  return {
    data: {
      manifest: {
        version: 'mock-v1',
        states: [{ code: 'EX', name: 'Fictional Example State', coverage: 'PARTIAL' as const }],
      },
      results: mockElectionResultsFixtures,
    },
    meta: metadata(),
  };
}

/** The web app shows "switched off" for exactly this text. */
const NO_SOURCE = { missing: 'No results source is available', missingStatus: 503 };
const LIVE = { ttlMs: RESULTS_CACHE_MS, cache: 'live' } as const;

// Live while results are counted: the CDN answers for at most ~10 seconds, and ETags let browsers skip the body.
router.get('/bootstrap', cache('live'), (req, res) => {
  if (!fromDatabase()) return respond(req, res, mockBootstrapPayload());
  // `?units=none` leaves out counties, which come from /contests/:id/results/current for one race.
  const includeUnits = req.query.units !== 'none';
  return respondV1(req, res, {
    ...LIVE, ...NO_SOURCE, store: overview, key: `bootstrap:${includeUnits}`,
    load: () => dbBootstrapPayload(prisma, readModelConfig(), new Date(), { includeUnits }),
  });
});

export function mockCurrentResult(contestId: string) {
  return mockElectionResultsFixtures.find((item) =>
    item.data?.contest.id === contestId || item.meta.request.contestId === contestId
  );
}

router.get('/contests/:id/results/current', cache('live'), async (req, res) => {
  if (fromDatabase()) {
    const { id } = req.params;
    try {
      if (!(await knownContestIds()).has(id)) return res.status(404).json({ error: 'Contest not found' });
    } catch (error) {
      console.error('[results] Failed to read the list of contests:', error instanceof Error ? error.message : error);
      return res.status(503).json({ error: 'Temporarily unavailable' });
    }
    return respondV1(req, res, { ...LIVE, store: contests, key: id, load: () => dbCurrentResult(prisma, readModelConfig(), id), missing: 'Contest not found' });
  }
  const result = mockCurrentResult(req.params.id);
  if (!result) return res.status(404).json({ error: 'Contest not found in mock fixtures' });
  respond(req, res, result);
});

export function mockSourceStatusPayload() {
  const sources = [mockPartialSenateResultsFixture.meta.source];
  return { data: { sources }, meta: metadata() };
}

router.get('/sources/status', cache('live'), (req, res) => {
  if (!fromDatabase()) return respond(req, res, mockSourceStatusPayload());
  return respondV1(req, res, { ...LIVE, ...NO_SOURCE, store: overview, key: 'sources', load: () => dbSourceStatusPayload(prisma, readModelConfig()) });
});

export default router;
