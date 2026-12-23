import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { verifyAdminAuth } from '../controllers/admin.controller.js';
import { CertificationInputError, certificationOverview, parseCounts, parseDeadlines, RECORDABLE_EVENTS, setDeadlines, stateTotals } from '../features/election-results/certification.js';
import { entryHistory, previewEntry, recordEntry, recordFinalRound, undoEntry, type EntryContext } from '../features/election-results/certification-entry.js';
import { ingestorOptionsFromEnv, runFinalsPass } from '../features/election-results/civicapi/run.js';
import type { FinalsReport } from '../features/election-results/civicapi/ingestor.js';
import { clearResultsCache } from './results-v1.routes.js';
import { safeJobError } from '../utils/error-answers.js';
import { settlementDisagreements } from '../services/kalshi/settlements.js';

/**
 * /api/admin/certification (#136, #153): each state's certification, recounts, deadline and final rounds, entered
 * from the state's own pages with their links. Each entry publishes new snapshots; undoing one is another entry.
 */
export const adminCertificationRouter = Router();
adminCertificationRouter.use(verifyAdminAuth);

const link = z.string().min(1).max(1000);
const notes = z.string().max(1000).nullable().optional();
const race = z.string().max(10);
const votes = z.number().int().nonnegative();
const entryBody = z.object({
  type: z.enum(Object.keys(RECORDABLE_EVENTS) as [keyof typeof RECORDABLE_EVENTS, ...Array<keyof typeof RECORDABLE_EVENTS>]),
  effectiveAt: z.string().min(1).max(40),
  sourceUrl: link,
  notes,
  races: z.array(race).max(60).nullable().optional(),
  counts: z.array(z.object({ race, totalVotes: votes, votes: z.array(z.object({ candidacyId: z.string().max(100), votes }).strict()).max(60) }).strict()).max(60).nullable().optional(),
}).strict();
// The preview's snapshot for each race (contest id to snapshot id): recording is refused when a count has moved since.
const recordBody = entryBody.extend({ expected: z.record(z.string().max(100), z.string().max(100)) }).strict();
const undoBody = z.object({ entryId: z.string().min(1).max(100), race: race.nullable().optional(), notes }).strict();
const countsBody = z.object({ text: z.string().max(50_000), race: race.nullable().optional() }).strict();
const deadlinesBody = z.object({
  deadlines: z.array(z.object({ state: z.string().max(2), deadline: z.string().max(10), sourceUrl: link, notes }).strict()).min(1).max(60).optional(),
  text: z.string().max(50_000).optional(),
}).strict();
const roundRow = z.object({ candidacyId: z.string().min(1).max(100), votes, isWinner: z.boolean() }).strict();
const roundBody = z.object({
  // The final round the form loaded (empty when there was none): saving is refused when another editor changed it since.
  expected: z.array(roundRow.extend({ round: z.number().int() }).strict()).max(20),
  round: z.number().int(),
  sourceUrl: link,
  certifiedAt: z.string().max(40).nullable().optional(),
  tieNote: notes,
  results: z.array(roundRow).max(20),
}).strict();

const contextFor = (res: import('express').Response): EntryContext => {
  const { artifactStore, artifactDir } = ingestorOptionsFromEnv();
  return { by: String(res.locals.adminUsername), store: { artifactStore, artifactDir } };
};

type Handler = (req: import('express').Request, res: import('express').Response) => Promise<unknown>;
const handle = (work: Handler, writes = false) => async (req: import('express').Request, res: import('express').Response) => {
  try {
    const body = await work(req, res);
    if (writes) clearResultsCache();
    res.json(body);
  } catch (error) {
    if (error instanceof CertificationInputError) return res.status(400).json({ error: error.message });
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ') });
    console.error('[certification] Failed:', error instanceof Error ? error.message : error);
    return res.status(500).json({ error: 'Certification update failed' });
  }
};

const MAX_HELD_SHOWN = 5;
/** What the admin reads after a refresh: the counts, the calls that were held back, and the races that failed. */
export function refreshAnswer({ status, message, callsHeld }: Pick<FinalsReport, 'status' | 'message' | 'callsHeld'>): { status: string; message: string } {
  // After the dot come the races that failed and why. A reason can be a raw database error, so it is checked first.
  const [summary, failed] = message.split(' · ');
  if (failed) console.error('[certification] Refresh had failures:', failed);
  const more = callsHeld.length - MAX_HELD_SHOWN;
  const held = callsHeld.length > 0 ? `calls not taken: ${callsHeld.slice(0, MAX_HELD_SHOWN).join('; ')}${more > 0 ? `; and ${more} more` : ''}` : null;
  return { status, message: [summary, held, failed ? safeJobError(failed) : null].filter(Boolean).join(' · ') };
}

adminCertificationRouter.get('/', handle(async () => ({ states: await certificationOverview(prisma) })));
/** Kalshi markets that settled on an outcome other than the race's winner, to look into (#136). */
adminCertificationRouter.get('/settlements/disagreements', handle(async () => {
  const settled = await prisma.marketSettlement.count({ where: { provider: 'KALSHI' } });
  return { settled, disagreements: await settlementDisagreements(prisma) };
}));
adminCertificationRouter.get('/:state/totals', handle(async (req) => ({ races: await stateTotals(prisma, String(req.params.state)) })));
/** Reads the state's latest count from civicAPI now, so a certification is compared with today's numbers. */
adminCertificationRouter.post('/:state/refresh', handle(async (req) => {
  return refreshAnswer(await runFinalsPass(prisma, { states: [String(req.params.state)] }));
}, true));
adminCertificationRouter.get('/:state/entries', handle(async (req) => ({ entries: await entryHistory(prisma, String(req.params.state)) })));
adminCertificationRouter.post('/:state/parse-counts', handle(async (req) => {
  const body = countsBody.parse(req.body);
  return parseCounts(body.text, await stateTotals(prisma, String(req.params.state)), body.race ?? null);
}));
adminCertificationRouter.post('/:state/preview', handle(async (req) =>
  previewEntry(prisma, { state: String(req.params.state), ...entryBody.parse(req.body) })));
adminCertificationRouter.post('/:state/entries', handle(async (req, res) => {
  const { expected, ...entry } = recordBody.parse(req.body);
  return recordEntry(prisma, { state: String(req.params.state), ...entry }, contextFor(res), expected);
}, true));
adminCertificationRouter.post('/:state/entries/undo', handle(async (req, res) =>
  undoEntry(prisma, { state: String(req.params.state), ...undoBody.parse(req.body) }, contextFor(res)), true));
adminCertificationRouter.put('/deadlines', handle(async (req) => {
  const body = deadlinesBody.parse(req.body);
  const deadlines = body.deadlines ?? parseDeadlines(body.text ?? '');
  if (deadlines.length === 0) throw new CertificationInputError('Paste at least one line: the state, the date and the link');
  return { saved: await setDeadlines(prisma, deadlines) };
}, true));
adminCertificationRouter.put('/races/:contestId/final-round', handle(async (req, res) => {
  const { expected, ...input } = roundBody.parse(req.body);
  return recordFinalRound(prisma, { contestId: String(req.params.contestId), ...input }, contextFor(res), expected);
}, true));
