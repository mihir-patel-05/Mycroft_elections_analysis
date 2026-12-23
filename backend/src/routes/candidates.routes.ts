import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { candidateController } from '../controllers/candidate.controller.js';
import { verifyAdminAuth } from '../controllers/admin.controller.js';
import { verifySyncAuth } from '../middleware/sync-auth.js';
import { oneFecSync } from './sync.routes.js';
import { candidateOutsideSpendingHandler, outsideSpendingCache } from './outside-spending.routes.js';
import { cache } from '../utils/v1-http.js';
import { rateLimitKey } from '../utils/client-key.js';

const router = Router();
// FEC data is synced daily.
const synced = cache('standard');

// The two breakdowns below read far more rows than any other page, so they get a tenth of the public allowance. A
// candidate page asks for each once: 150 candidates per address every 15 minutes.
const breakdownLimiter = rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { error: 'Too many finance requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Get candidates with filters and pagination
router.get('/', synced, (req, res) => candidateController.getCandidates(req, res));

// Get candidate by FEC candidate ID (must come before /:id to avoid conflict)
router.get('/fec/:candidateId', synced, (req, res) => candidateController.getCandidateByCandidateId(req, res));

// Get candidate by database ID
router.get('/:id', synced, (req, res) => candidateController.getCandidateById(req, res));

// Get detailed candidate finances (funding sources, top donors, spending categories)
router.get('/:id/finances/detailed', synced, breakdownLimiter, (req, res) => candidateController.getCandidateDetailedFinances(req, res));

// Get lobby/industry breakdown of donations for this candidate
router.get('/:id/lobby-breakdown', synced, breakdownLimiter, (req, res) => candidateController.getCandidateLobbyBreakdown(req, res));

// Independent expenditures (FEC Schedule E) for and against this candidate
router.get('/:id/outside-spending', outsideSpendingCache, candidateOutsideSpendingHandler);

// Get candidate finances (basic summary)
router.get('/:id/finances', synced, (req, res) => candidateController.getCandidateFinances(req, res));

// Every itemized receipt, with each donor's name, employer and city. No page uses it, and the FEC limits what such
// lists may be used for (52 U.S.C. 30111(a)(4)), so it is for admins only.
router.get('/:id/receipts', cache('private'), verifyAdminAuth, (req, res) => candidateController.getCandidateReceipts(req, res));

// Every itemized disbursement: admins only, as above
router.get('/:id/disbursements', cache('private'), verifyAdminAuth, (req, res) => candidateController.getCandidateDisbursements(req, res));

// Manually sync candidate data from FEC API (for refreshing stale data)
router.post('/:id/sync', verifySyncAuth, oneFecSync((req, res) => candidateController.syncCandidateData(req, res)));

export default router;
