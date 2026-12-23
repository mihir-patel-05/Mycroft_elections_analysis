import compression from 'compression';
import { Router } from 'express';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { NEWS_2028_SOURCE_KEY, NEWS_CYCLE, newsQuery } from '../features/election-news/contracts.js';
import { answerPlace, keptWindow, news2028Answer } from '../features/election-news/read.js';
import { electionNewsProblem } from '../features/election-news/run.js';
import { AnswerStore, cache, respondV1, setCache } from '../utils/v1-http.js';

/** GET /api/v1/news/2028 (specs/021-2028-news): articles that are, or may be, about the presidential race. */
const router = Router();
router.use('/news', compression());

const answers = new AnswerStore();

router.get('/news/:year', cache('standard'), async (req, res) => {
  const refuse = (status: 400 | 404, error: string) => {
    setCache(res, 'private');
    res.status(status).json({ error });
  };
  if (req.params.year !== String(NEWS_CYCLE)) return refuse(404, `We collect news about the ${NEWS_CYCLE} race only.`);
  if (!env.NEWS_2028_ENABLED) return refuse(404, 'News about the 2028 race is turned off');
  const parsed = newsQuery.safeParse(req.query);
  if (!parsed.success) return refuse(400, parsed.error.issues[0].message);

  const load = async () => {
    const answer = await news2028Answer(prisma, parsed.data, new Date(), NEWS_2028_SOURCE_KEY, keptWindow);
    const { collection } = answer.data;
    if (collection.state === 'never' && electionNewsProblem()) collection.state = 'pending';
    return answer;
  };
  // The window is read at most once a minute and shared with `load`. If it can't be read, `load` answers the 503.
  const { people } = await keptWindow(prisma, parsed.data.days, new Date(), NEWS_2028_SOURCE_KEY).catch(() => ({ people: [] }));
  await respondV1(req, res, { ...answerPlace(parsed.data, people), store: answers, cache: 'standard', load });
});

export default router;
