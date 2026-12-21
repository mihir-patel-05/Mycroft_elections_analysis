import { Router } from 'express';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { getPollsDb } from '../config/polls-database.js';
import { FIELD_CYCLE } from '../features/presidential-field/contracts.js';
import { fieldAnswer } from '../features/presidential-field/service.js';
import { cache, respondV1, setCache } from '../utils/v1-http.js';

/** GET /api/v1/field/2028 (specs/016-presidential-field): who can be picked in 2028, and why each person is there. */
const router = Router();

router.get('/field/:year', cache('short'), async (req, res) => {
  if (req.params.year !== String(FIELD_CYCLE)) {
    setCache(res, 'private');
    res.status(404).json({ error: `We keep the presidential field for ${FIELD_CYCLE} only.` });
    return;
  }
  // 15 seconds here and 30 in browsers and the CDN, so an admin's change shows within about a minute.
  await respondV1(req, res, {
    key: `field:${FIELD_CYCLE}`, ttlMs: 15_000, cache: 'short',
    load: () => fieldAnswer(prisma, env.POLLS_ENABLED ? getPollsDb() : null),
  });
});

export default router;
