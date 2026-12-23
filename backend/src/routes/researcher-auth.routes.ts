import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { researcherAuth, researcherAuthController } from '../controllers/researcher-auth.controller.js';
import { rateLimitKey } from '../utils/client-key.js';

const router = Router();

// As for admin sign-in: 10 failures per address in 15 minutes.
const loginLimiter = rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  // An answer of "wait" checked no password, so trying again too soon doesn't count either.
  requestWasSuccessful: (_req, res) => res.statusCode < 400 || res.statusCode === 429,
  message: { error: 'Too many login attempts. Please try again later.' },
});

router.post('/login', loginLimiter, (req, res) => researcherAuthController.login(req, res));
router.get('/me', researcherAuth, (req, res) => researcherAuthController.me(req, res));
router.post('/logout', researcherAuth, (req, res) => researcherAuthController.logout(req, res));

export default router;
