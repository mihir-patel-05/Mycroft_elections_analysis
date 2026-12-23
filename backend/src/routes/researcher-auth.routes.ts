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

// Per address, and before the token is checked. Each research page asks /me once or twice as it opens, and the site signs
// someone out if that fails, so this is far above what an office sharing one address sends.
const sessionLimit = {
  keyGenerator: rateLimitKey,
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please wait a minute and try again.' },
};
const meLimiter = rateLimit(sessionLimit);
// Counted apart from /me, so a busy page never stops anyone signing out.
const logoutLimiter = rateLimit(sessionLimit);

router.post('/login', loginLimiter, (req, res) => researcherAuthController.login(req, res));
router.get('/me', meLimiter, researcherAuth, (req, res) => researcherAuthController.me(req, res));
router.post('/logout', logoutLimiter, researcherAuth, (req, res) => researcherAuthController.logout(req, res));

export default router;
