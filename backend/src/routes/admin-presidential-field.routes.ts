import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { verifyAdminAuth } from '../controllers/admin.controller.js';
import { createBody, cycleQuery, updateBody } from '../features/presidential-field/contracts.js';
import {
  addCandidate, FieldConflictError, FieldInputError, FieldNotFoundError, listCandidates, removeCandidate, updateCandidate,
} from '../features/presidential-field/service.js';
import { fecSuggestions, SuggestionsUnavailableError } from '../features/presidential-field/suggestions.js';

/**
 * /api/admin/presidential-field (specs/016-presidential-field): who is running for president, kept by hand. FEC
 * filings are only suggestions; nothing is added without an admin.
 */
export const adminPresidentialFieldRouter = Router();
adminPresidentialFieldRouter.use(verifyAdminAuth);

/** The dashboard's words for the fields, for error messages. */
const LABELS: Record<string, string> = {
  name: 'Name', party: 'Party', status: 'Status', statusDate: 'Date', homeState: 'Home state', sourceUrl: 'Source link',
  fecCandidateId: 'FEC ID', notes: 'Notes', cycle: 'Year',
};
const explain = (error: z.ZodError) => error.issues.map(({ path, message }) => {
  const field = path.length ? LABELS[String(path[0])] ?? String(path[0]) : null;
  return field ? `${field}: ${message}` : message;
}).join('; ');

type Handler = (req: Request, res: Response) => Promise<unknown>;
const handle = (work: Handler, status = 200) => async (req: Request, res: Response) => {
  try {
    res.status(status).json(await work(req, res));
  } catch (error) {
    if (error instanceof z.ZodError) res.status(400).json({ error: explain(error) });
    else if (error instanceof FieldInputError) res.status(400).json({ error: error.message });
    else if (error instanceof FieldNotFoundError) res.status(404).json({ error: error.message });
    else if (error instanceof FieldConflictError) res.status(409).json({ error: error.message });
    else if (error instanceof SuggestionsUnavailableError) res.status(503).json({ error: error.message, code: error.code });
    else {
      console.error('[field] Admin request failed:', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'The list could not be read or changed. Try again.' });
    }
  }
};

const admin = (res: Response) => String(res.locals.adminUsername ?? 'admin');

adminPresidentialFieldRouter.get('/', handle(async (req) => {
  const { cycle } = cycleQuery.parse(req.query);
  return { cycle, candidates: await listCandidates(prisma, cycle) };
}));
adminPresidentialFieldRouter.get('/suggestions', handle(async (req) => {
  const { cycle } = cycleQuery.parse(req.query);
  return { cycle, ...await fecSuggestions(cycle, await listCandidates(prisma, cycle)) };
}));
adminPresidentialFieldRouter.post('/', handle(async (req, res) =>
  ({ candidate: await addCandidate(prisma, createBody.parse(req.body), admin(res)) }), 201));
adminPresidentialFieldRouter.patch('/:id', handle(async (req, res) =>
  ({ candidate: await updateCandidate(prisma, String(req.params.id), updateBody.parse(req.body), admin(res)) })));
adminPresidentialFieldRouter.delete('/:id', handle(async (req) =>
  ({ removed: (await removeCandidate(prisma, String(req.params.id))).id })));
