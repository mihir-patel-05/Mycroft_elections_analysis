import type { AddressInfo } from 'node:net';
import express from 'express';
import { createAuthRouter, type AuthRouterOptions, type AuthSettings } from './auth.routes.js';

export const AUTH_TEST_SETTINGS: AuthSettings = {
  enabled: true,
  googleClientId: 'test-client.apps.googleusercontent.com',
  sessionTtlDays: 30,
  cookie: { sameSite: 'none' },
  rateLimitMax: 20,
};

/** The sign-in routes on a throwaway server, as server.ts mounts them (JSON body parsing, /api/auth). */
export async function startAuthServer(options: Partial<AuthRouterOptions> & Pick<AuthRouterOptions, 'db'>) {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', createAuthRouter({ settings: AUTH_TEST_SETTINGS, ...options }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
  return {
    base,
    post: (path: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    delete: (path: string, headers: Record<string, string> = {}) =>
      fetch(`${base}${path}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' }),
    get: (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** `mycroft_session=<token>` from a response's Set-Cookie, ready to send back. */
export function sessionCookieFrom(response: Response): string | undefined {
  const header = response.headers.getSetCookie().find((cookie) => cookie.startsWith('mycroft_session='));
  return header?.split(';')[0];
}
