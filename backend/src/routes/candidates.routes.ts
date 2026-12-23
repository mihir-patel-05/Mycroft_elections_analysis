import { Router } from 'express';
import { candidateController } from '../controllers/candidate.controller.js';
import { verifySyncAuth } from '../middleware/sync-auth.js';
import { oneFecSync } from './sync.routes.js';
import { candidateOutsideSpendingHandler, outsideSpendingCache } from './outside-spending.routes.js';
import { cache } from '../utils/v1-http.js';

const router = Router();
// FEC data is synced daily.
const synced = cache('standard');

// Get candidates with filters and pagination
router.get('/', synced, (req, res) => candidateController.getCandidates(req, res));

// Get candidate by FEC candidate ID (must come before /:id to avoid conflict)
router.get('/fec/:candidateId', synced, (req, res) => candidateController.getCandidateByCandidateId(req, res));

// Get candidate by database ID
router.get('/:id', synced, (req, res) => candidateController.getCandidateById(req, res));

// Get detailed candidate finances (funding sources, top donors, spending categories)
router.get('/:id/finances/detailed', synced, (req, res) => candidateController.getCandidateDetailedFinances(req, res));

// Get lobby/industry breakdown of donations for this candidate
router.get('/:id/lobby-breakdown', synced, (req, res) => candidateController.getCandidateLobbyBreakdown(req, res));

// Independent expenditures (FEC Schedule E) for and against this candidate
router.get('/:id/outside-spending', outsideSpendingCache, candidateOutsideSpendingHandler);

// Get candidate finances (basic summary)
router.get('/:id/finances', synced, (req, res) => candidateController.getCandidateFinances(req, res));

// Get candidate receipts
router.get('/:id/receipts', synced, (req, res) => candidateController.getCandidateReceipts(req, res));

// Get candidate disbursements
router.get('/:id/disbursements', synced, (req, res) => candidateController.getCandidateDisbursements(req, res));

// Manually sync candidate data from FEC API (for refreshing stale data)
router.post('/:id/sync', verifySyncAuth, oneFecSync((req, res) => candidateController.syncCandidateData(req, res)));

export default router;
