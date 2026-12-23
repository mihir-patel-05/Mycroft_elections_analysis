import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  claimGoogleToken, createSession, deleteAccount, findSession, revokeAllSessions, revokeSession, upsertGoogleUser, type AccountsDb,
} from '../features/accounts/accounts.js';
import { readCookie, SESSION_COOKIE, sessionCookieOptions, type CookieSettings } from '../features/accounts/cookie.js';
import { createGoogleIdTokenVerifier, GoogleTokenError, type VerifyGoogleIdToken } from '../features/accounts/google-id-token.js';
import { rateLimitKey } from '../utils/client-key.js';

export interface AuthSettings {
  /** ACCOUNTS_ENABLED and GOOGLE_CLIENT_ID both set. */
  enabled: boolean;
  googleClientId?: string;
  sessionTtlDays: number;
  cookie: CookieSettings;
  /** Google sign-in attempts per IP per 15 minutes. */
  rateLimitMax: number;
}

export interface AuthRouterOptions {
  db: AccountsDb;
  settings: AuthSettings;
  /** For tests. Without it, tokens are checked against Google's published keys. */
  verify?: VerifyGoogleIdToken;
}

const signInBody = z.object({ credential: z.string().min(1).max(8_192) });

const NOT_CONFIGURED = { error: 'Sign-in is not configured' };
const SIGNED_OUT = { error: 'Not signed in' };

/** Express 4 doesn't catch a rejected handler; answer 500 instead of leaving the request hanging. */
const handle = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler => (req, res) => {
  fn(req, res).catch((error: unknown) => {
    console.error('Sign-in route failed:', error instanceof Error ? error.name : 'unknown error');
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong' });
  });
};

/**
 * Google sign-in (specs/015-google-sign-in), mounted at /api/auth beside the researcher login:
 * - `POST /google` `{ credential }`: checks Google's ID token, finds or creates the user, sets the session cookie.
 * - `GET /me`: the signed-in user, or 401.
 * - `POST /logout`: ends the session and clears the cookie.
 * - `POST /logout-all`: ends every session of the signed-in user.
 * - `DELETE /me`: deletes the signed-in user and their sessions.
 *
 * Every answer is `no-store`. While switched off, each route answers 503 and writes nothing.
 */
export function createAuthRouter({ db, settings, verify }: AuthRouterOptions): Router {
  const router = Router();
  const on = settings.enabled && Boolean(settings.googleClientId);
  const verifyToken = on ? (verify ?? createGoogleIdTokenVerifier({ clientId: settings.googleClientId! })) : undefined;
  const clearOptions = sessionCookieOptions(settings.cookie);

  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  const configured: RequestHandler = (_req, res, next) => {
    if (on) next();
    else res.status(503).json(NOT_CONFIGURED);
  };
  // A cross-site page can't send JSON without a CORS preflight, which only the allowed origins pass.
  const jsonOnly: RequestHandler = (req, res, next) => {
    if (req.is('application/json')) next();
    else res.status(415).json({ error: 'Send JSON (Content-Type: application/json)' });
  };
  const limiter = rateLimit({
    keyGenerator: rateLimitKey,
    windowMs: 15 * 60 * 1000,
    max: settings.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req: Request, res: Response, _next: NextFunction) => {
      res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
    },
  });

  router.post('/google', noStore, configured, limiter, jsonOnly, handle(async (req, res) => {
    const body = signInBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Send the Google credential as { "credential": "..." }' });
      return;
    }
    let identity;
    try {
      identity = await verifyToken!(body.data.credential);
    } catch (error) {
      if (error instanceof GoogleTokenError && error.reason === 'unavailable') {
        res.status(503).json({ error: "Couldn't reach Google to check the sign-in. Try again." });
      } else {
        res.status(401).json({ error: "Google couldn't confirm this account." });
      }
      return;
    }
    // Each Google token starts one session, so a copied one can't start more.
    if (!(await claimGoogleToken(db, body.data.credential))) {
      res.status(401).json({ error: 'This sign-in was already used. Sign in again.' });
      return;
    }
    const user = await upsertGoogleUser(db, identity);
    const { token, expiresAt } = await createSession(db, user.id, settings.sessionTtlDays);
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions(settings.cookie, expiresAt));
    res.json({ user: { email: user.email, name: user.name }, expiresAt: expiresAt.toISOString() });
  }));

  router.get('/me', noStore, configured, handle(async (req, res) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const session = await findSession(db, token);
    if (!session) {
      if (token) res.clearCookie(SESSION_COOKIE, clearOptions);
      res.status(401).json(SIGNED_OUT);
      return;
    }
    res.json({ user: { email: session.user.email, name: session.user.name }, expiresAt: session.expiresAt.toISOString() });
  }));

  router.post('/logout', noStore, configured, jsonOnly, handle(async (req, res) => {
    await revokeSession(db, readCookie(req.headers.cookie, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE, clearOptions);
    res.status(204).end();
  }));

  /** For the two routes that act on the whole account: 401 without a live session, else 204 and signed out here too. */
  const endAll = (act: typeof revokeAllSessions) => handle(async (req, res) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const done = await act(db, token);
    if (token) res.clearCookie(SESSION_COOKIE, clearOptions);
    if (done) res.status(204).end();
    else res.status(401).json(SIGNED_OUT);
  });
  router.post('/logout-all', noStore, configured, jsonOnly, endAll(revokeAllSessions));
  router.delete('/me', noStore, configured, jsonOnly, endAll(deleteAccount));

  return router;
}
