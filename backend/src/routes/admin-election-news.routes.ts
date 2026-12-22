import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { verifyAdminAuth } from '../controllers/admin.controller.js';
import { ArticleNotFoundError, listArticles, newsStatus, relabelArticle, RelabelInputError } from '../features/election-news/admin.js';
import { adminListQuery, relabelBody } from '../features/election-news/contracts.js';

/**
 * /api/admin/election-news (specs/021-2028-news): recent articles about the 2028 race, what each search cost, and
 * corrections. Works while the news is switched off, so an admin can check the labels before readers see them.
 */
export const adminElectionNewsRouter = Router();
adminElectionNewsRouter.use(verifyAdminAuth);

/** The dashboard's words for the fields, for error messages. */
const LABELS: Record<string, string> = { relation: 'Label', topic: 'Topic', hidden: 'Hidden', people: 'People', show: 'Show', days: 'Published', q: 'Words', page: 'Page' };
const explain = (error: z.ZodError) => error.issues.map(({ path, message }) => {
  const field = path.length ? LABELS[String(path[0])] ?? String(path[0]) : null;
  return field ? `${field}: ${message}` : message;
}).join('; ');

const handle = (work: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    res.json(await work(req, res));
  } catch (error) {
    if (error instanceof z.ZodError) res.status(400).json({ error: explain(error) });
    else if (error instanceof RelabelInputError) res.status(400).json({ error: error.message });
    else if (error instanceof ArticleNotFoundError) res.status(404).json({ error: error.message });
    else {
      console.error('[news-2028] Admin request failed:', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'The 2028 news could not be read or changed. Try again.' });
    }
  }
};

adminElectionNewsRouter.get('/', handle((req) => listArticles(prisma, adminListQuery.parse(req.query))));
adminElectionNewsRouter.get('/status', handle(() => newsStatus(prisma)));
adminElectionNewsRouter.post('/:id/labels', handle((req, res) =>
  relabelArticle(prisma, String(req.params.id), relabelBody.parse(req.body), String(res.locals.adminUsername ?? 'admin'))));
