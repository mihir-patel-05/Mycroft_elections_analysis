import { Router, type Request, type Response } from 'express';
import candidatesRoutes from './candidates.routes.js';
import syncRoutes from './sync.routes.js';
import electionsRoutes from './elections.routes.js';
import adminRoutes from './admin.routes.js';
import deadlinesRoutes from './deadlines.routes.js';
import researcherAuthRoutes from './researcher-auth.routes.js';
import { createAuthRouter } from './auth.routes.js';
import researchRoutes from './research.routes.js';
import resultsV1Routes from './results-v1.routes.js';
import historyV1Routes from './history-v1.routes.js';
import replayV1Routes from './replay-v1.routes.js';
import fieldV1Routes from './field-v1.routes.js';
import news2028V1Routes from './news-2028-v1.routes.js';
import predictionMarketsRoutes from './prediction-markets.routes.js';
import districtsRoutes from './districts.routes.js';
import demographicsRoutes from './demographics.routes.js';
import outsideSpendingRoutes from './outside-spending.routes.js';
import indicatorsRoutes from './indicators.routes.js';
import pollsRoutes from './polls.routes.js';
import { adminLiveStreamsRouter, liveStreamsRouter } from './live-streams.routes.js';
import { adminCertificationRouter } from './admin-certification.routes.js';
import { adminPresidentialFieldRouter } from './admin-presidential-field.routes.js';
import { adminElectionNewsRouter } from './admin-election-news.routes.js';
import { adminWarRoomFlagsRouter, warRoomFlagsRouter } from './war-room-flags.routes.js';
import costOfLivingRoutes from './cost-of-living.routes.js';
import earlyVoteRoutes from './early-vote.routes.js';
import adminPollsRoutes from './admin-polls.routes.js';
import newsRoutes from './news.routes.js';
import { candidateController } from '../controllers/candidate.controller.js';
import { checkDatabase } from '../services/monitoring/readiness.js';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { cache } from '../utils/v1-http.js';

const router = Router();

// Mount routes
router.use('/candidates', candidatesRoutes);
router.use('/sync', syncRoutes);
router.use('/elections', electionsRoutes);
router.use('/admin/polls', adminPollsRoutes);
router.use('/admin/live-streams', adminLiveStreamsRouter);
router.use('/admin/certification', adminCertificationRouter);
router.use('/admin/presidential-field', adminPresidentialFieldRouter);
router.use('/admin/election-news', adminElectionNewsRouter);
router.use('/admin/war-room/flags', adminWarRoomFlagsRouter);
router.use('/admin', adminRoutes);
router.use('/deadlines', deadlinesRoutes);
router.use('/auth/researcher', researcherAuthRoutes);
// Google sign-in (specs/015-google-sign-in): /auth/google, /auth/me, /auth/logout. 503 until switched on.
router.use('/auth', createAuthRouter({
  db: prisma,
  settings: {
    enabled: env.ACCOUNTS_ENABLED,
    googleClientId: env.GOOGLE_CLIENT_ID,
    sessionTtlDays: env.USER_SESSION_TTL_DAYS,
    cookie: { sameSite: env.AUTH_COOKIE_SAME_SITE, domain: env.AUTH_COOKIE_DOMAIN },
    rateLimitMax: env.AUTH_RATE_LIMIT_MAX,
  },
}));
router.use('/research', researchRoutes);
// Before the results routes, which answer 404 to everything under /v1 while no results source is on.
if (env.WHITEHALL_API_ENABLED) {
  router.use('/v1', historyV1Routes);
  router.use('/v1', replayV1Routes);
  router.use('/v1', fieldV1Routes);
  router.use('/v1', news2028V1Routes);
}
router.use('/v1', resultsV1Routes);
router.use('/prediction-markets', predictionMarketsRoutes);
router.use('/districts', districtsRoutes);
router.use('/demographics', demographicsRoutes);
router.use('/outside-spending', outsideSpendingRoutes);
router.use('/indicators', indicatorsRoutes);
router.use('/polls', pollsRoutes);
router.use('/news', newsRoutes);
router.use('/live-streams', liveStreamsRouter);
router.use('/war-room/flags', warRoomFlagsRouter);
router.use('/cost-of-living', costOfLivingRoutes);
router.use('/early-vote', earlyVoteRoutes);

// Static catalog of supported lobbies (for UI legends/filters)
router.get('/lobbies', cache('stable'), (req, res) => candidateController.getLobbyCatalog(req, res));

// Liveness intentionally avoids database/provider calls. Railway and container
// smoke tests can use this to determine whether the HTTP process is running.
router.get('/health/live', cache('private'), (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: '2026 Midterms API',
  });
});

const readinessHandler = async (_req: Request, res: Response) => {
  // A query that fails or takes over 5 seconds is a 503, so an uptime check sees the database is down (specs/014-monitoring).
  const database = await checkDatabase(prisma);
  if (database.ok) {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      service: '2026 Midterms API',
      database: 'connected',
    });
  } else {
    // The driver error can name hosts and credentials; keep it in the logs, not the response.
    console.error('Readiness check failed:', database.reason);
    res.status(503).json({
      status: 'error',
      timestamp: new Date().toISOString(),
      service: '2026 Midterms API',
      database: 'disconnected',
    });
  }
};

// Readiness is database-aware but deliberately independent of upstream result
// providers so the API can continue serving a last-known-good snapshot.
// Health checks are never cached: a CDN answering for a dead server would hide it.
router.get('/health/ready', cache('private'), readinessHandler);

// Preserve the original endpoint for existing deployments and monitors.
router.get('/health', cache('private'), readinessHandler);

export default router;
