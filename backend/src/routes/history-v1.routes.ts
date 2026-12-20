import compression from 'compression';
import { Router } from 'express';

/**
 * Past results and comparisons under /api/v1 (#137, #138): /elections, /compare and /places/:id.
 * The contract is in docs/plans/phase-2-contracts.md.
 */
const router = Router();
router.use(['/elections', '/compare', '/places'], compression());

export default router;
