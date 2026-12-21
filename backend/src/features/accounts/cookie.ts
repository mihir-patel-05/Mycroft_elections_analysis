import type { CookieOptions } from 'express';

export const SESSION_COOKIE = 'mycroft_session';
/** The cookie goes only to the sign-in routes, never with the public reads, so those stay cacheable. */
export const SESSION_COOKIE_PATH = '/api/auth';

export interface CookieSettings {
  /** `none` while web and api are on different sites; `lax` once they share a domain. */
  sameSite: 'none' | 'lax';
  /** The shared parent domain, with `lax`. Unset: api's own host only. */
  domain?: string;
}

/** One cookie's value from a `Cookie` request header, or undefined. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at).trim() !== name) continue;
    const value = part.slice(at + 1).trim();
    try {
      return decodeURIComponent(value) || undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The session cookie's attributes (specs/015-google-sign-in, decision 1). Always `HttpOnly` and `Secure`. With `none`
 * it is also `Partitioned`: stored under the site open in the tab, so the browser keeps it for api while web, a
 * different site on *.up.railway.app, is open, and sends it from no other site's pages.
 */
export function sessionCookieOptions(settings: CookieSettings, expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: settings.sameSite,
    ...(settings.sameSite === 'none' ? { partitioned: true } : {}),
    path: SESSION_COOKIE_PATH,
    ...(settings.domain ? { domain: settings.domain } : {}),
    ...(expires ? { expires } : {}),
  };
}
