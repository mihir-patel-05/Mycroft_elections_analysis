import compression from 'compression';
import { Router } from 'express';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { NEWS_2028_SOURCE_KEY, NEWS_CYCLE, newsQuery } from '../features/election-news/contracts.js';
import { keptWindow, news2028Answer } from '../features/election-news/read.js';
import { electionNewsProblem } from '../features/election-news/run.js';
import { cache, respondV1, setCache } from '../utils/v1-http.js';

/** GET /api/v1/news/2028 (specs/021-2028-news): articles that are, or may be, about the presidential race. */
const router = Router();
router.use('/news', compression());

const TTL_MS = 60_000;

router.get('/news/:year', cache('standard'), async (req, res) => {
  const refuse = (status: 400 | 404, error: string) => {
    setCache(res, 'private');
    res.status(status).json({ error });
  };
  if (req.params.year !== String(NEWS_CYCLE)) return refuse(404, `We collect news about the ${NEWS_CYCLE} race only.`);
  if (!env.NEWS_2028_ENABLED) return refuse(404, 'News about the 2028 race is turned off');
  const parsed = newsQuery.safeParse(req.query);
  if (!parsed.success) return refuse(400, parsed.error.issues[0].message);

  const { days, person, topic, about } = parsed.data;
  const load = async () => {
    const answer = await news2028Answer(prisma, parsed.data, new Date(), NEWS_2028_SOURCE_KEY, keptWindow);
    const { collection } = answer.data;
    if (collection.state === 'never' && electionNewsProblem()) collection.state = 'pending';
    return answer;
  };
  // Anyone can make up names, and the answers of every v1 route share one cache of 500. So answers for a person all use
  // one place in it and are never reused: filtering the window kept in memory takes milliseconds.
  const kept = person ? { key: 'news:2028:person', ttlMs: 0 } : { key: `news:2028:${days}:${topic ?? 'all'}:${about ? 'about' : 'any'}`, ttlMs: TTL_MS };
  await respondV1(req, res, { ...kept, cache: 'standard', load });
});

export default router;
