import compression from 'compression';
import { Router } from 'express';

/**
 * The election-night replay, how the count came in, and the signal scorecard under /api/v1 (#138):
 * /replay/:year and /scorecard/:year. The contract is in docs/plans/phase-2-contracts.md.
 */
const router = Router();
router.use(['/replay', '/scorecard'], compression());

export default router;
