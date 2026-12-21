import { Router } from 'express';
import { deadlineController } from '../controllers/deadline.controller.js';
import { cache } from '../utils/v1-http.js';

const router = Router();

// Public endpoint - Get active upcoming deadlines
router.get('/', cache('standard'), (req, res) => deadlineController.getPublicDeadlines(req, res));

export default router;

