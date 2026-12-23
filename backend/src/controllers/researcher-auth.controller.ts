import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { claimLoginAttempt, clearLoginFailures } from '../services/login-throttle.service.js';
import { passwordMatches } from '../services/passwords.js';
import { logSignIn } from '../services/sign-in-log.js';
import { logError } from '../utils/safe-error.js';

const JWT_EXPIRES_IN = '24h';
/** Named in every token and checked on the way back, so a token made for anything else is refused here. */
export const JWT_NAMES = { issuer: 'mycroft-api', audience: 'mycroft-research' };

interface ResearcherJwtPayload {
  sub: string;   // researcher user id
  email: string;
  tv: number;    // the account's tokenVersion when the token was made
}

export interface ResearcherRequest extends Request {
  researcher?: { id: string; email: string; name: string | null };
}

export async function researcherAuth(req: ResearcherRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized', message: 'Missing bearer token' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  let payload: ResearcherJwtPayload;
  try {
    payload = jwt.verify(token, env.RESEARCHER_JWT_SECRET, { algorithms: ['HS256'], ...JWT_NAMES }) as ResearcherJwtPayload;
  } catch {
    res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired token' });
    return;
  }

  if (typeof payload?.sub !== 'string') {
    res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired token' });
    return;
  }

  try {
    const user = await prisma.researcherUser.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Unauthorized', message: 'Account inactive' });
      return;
    }
    if (payload.tv !== user.tokenVersion) {
      res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired token' });
      return;
    }

    req.researcher = { id: user.id, email: user.email, name: user.name };
    next();
  } catch (error) {
    logError('Error verifying researcher session:', error);
    res.status(500).json({ error: 'Authentication service unavailable' });
  }
}

export const researcherAuthController = {
  async login(req: Request, res: Response): Promise<void> {
    const { email, password } = req.body ?? {};
    // Postgres rejects NUL bytes, and bcrypt throws on non-strings; refuse both up front.
    if (
      typeof email !== 'string' || typeof password !== 'string' || !email || !password ||
      email.includes('\0') || email.length > 320 || password.length > 1024
    ) {
      res.status(400).json({ error: 'Email and password required' });
      return;
    }

    try {
      const attempt = await claimLoginAttempt(prisma, 'researcher', email.toLowerCase(), req.ip);
      if (!attempt.allowed) {
        logSignIn('researcher_sign_in', 'refused', { address: req.ip });
        res.set('Retry-After', String(attempt.retryAfterSeconds));
        res.status(429).json({ error: `Too many login attempts. Try again in ${attempt.retryAfterSeconds} seconds.` });
        return;
      }

      const user = await prisma.researcherUser.findUnique({ where: { email: email.toLowerCase() } });
      // Checked even without an active account, so the time taken doesn't show whether one exists.
      const ok = await passwordMatches(password, user?.isActive ? user.passwordHash : null);
      if (!user || !ok) {
        logSignIn('researcher_sign_in', 'failed', { accountId: user?.id, address: req.ip, failures: attempt.failures });
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      await clearLoginFailures(prisma, 'researcher', email.toLowerCase(), req.ip);

      const token = jwt.sign(
        { sub: user.id, email: user.email, tv: user.tokenVersion } satisfies ResearcherJwtPayload,
        env.RESEARCHER_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: JWT_EXPIRES_IN, ...JWT_NAMES },
      );

      await prisma.researcherUser.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });
      logSignIn('researcher_sign_in', 'ok', { accountId: user.id, address: req.ip });

      res.json({
        token,
        user: { id: user.id, email: user.email, name: user.name },
      });
    } catch (error) {
      logError('Error during researcher login:', error);
      res.status(500).json({ error: 'Authentication failed' });
    }
  },

  async me(req: ResearcherRequest, res: Response): Promise<void> {
    res.json({ user: req.researcher });
  },

  /** Ends every token this researcher holds: tokens aren't stored one by one, so signing out anywhere signs out everywhere. */
  async logout(req: ResearcherRequest, res: Response): Promise<void> {
    try {
      await prisma.researcherUser.updateMany({ where: { id: req.researcher!.id }, data: { tokenVersion: { increment: 1 } } });
      res.json({ message: 'Signed out' });
    } catch (error) {
      logError('Error during researcher sign-out:', error);
      res.status(500).json({ error: 'Sign-out failed' });
    }
  },
};
