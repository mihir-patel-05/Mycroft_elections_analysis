import { Router } from 'express';
import { adminController, verifyAdminAuth } from '../controllers/admin.controller.js';
import { deadlineController } from '../controllers/deadline.controller.js';
import rateLimit from 'express-rate-limit';
import { rateLimitKey } from '../utils/client-key.js';

const router = Router();

const loginLimiter = rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  // Only failures count, so colleagues on one network don't use up each other's attempts.
  skipSuccessfulRequests: true,
  // An answer of "wait" checked no password, so trying again too soon doesn't count either.
  requestWasSuccessful: (_req, res) => res.statusCode < 400 || res.statusCode === 429,
  message: { error: 'Too many login attempts. Please try again later.' },
});

// Public endpoint to verify password
router.post('/verify', loginLimiter, (req, res) => adminController.verifyPassword(req, res));

// Protected endpoints (require x-admin-key header)
router.post('/logout', verifyAdminAuth, (req, res) => adminController.logout(req, res));
router.get('/stats', verifyAdminAuth, (req, res) => adminController.getStats(req, res));
router.get('/sync-status', verifyAdminAuth, (req, res) => adminController.getSyncStatus(req, res));
router.post('/sync', verifyAdminAuth, (req, res) => adminController.triggerSync(req, res));
router.post('/generate-elections', verifyAdminAuth, (req, res) => adminController.triggerGenerateElections(req, res));

// Deadline management (protected)
router.get('/deadlines', verifyAdminAuth, (req, res) => deadlineController.getAllDeadlines(req, res));
router.post('/deadlines', verifyAdminAuth, (req, res) => deadlineController.createDeadline(req, res));
router.put('/deadlines/:id', verifyAdminAuth, (req, res) => deadlineController.updateDeadline(req, res));
router.delete('/deadlines/:id', verifyAdminAuth, (req, res) => deadlineController.deleteDeadline(req, res));

export default router;
