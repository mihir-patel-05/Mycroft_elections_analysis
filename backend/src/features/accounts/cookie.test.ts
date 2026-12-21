import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readCookie, SESSION_COOKIE, sessionCookieOptions } from './cookie.js';

describe('the session cookie', () => {
  test('is read from a Cookie header among others', () => {
    assert.equal(readCookie(`a=1; ${SESSION_COOKIE}=abc-_123; b=2`, SESSION_COOKIE), 'abc-_123');
    assert.equal(readCookie(`${SESSION_COOKIE}=x`, SESSION_COOKIE), 'x');
  });

  test('is missing when absent, empty, or malformed', () => {
    assert.equal(readCookie(undefined, SESSION_COOKIE), undefined);
    assert.equal(readCookie('a=1; b=2', SESSION_COOKIE), undefined);
    assert.equal(readCookie(`${SESSION_COOKIE}=`, SESSION_COOKIE), undefined);
    assert.equal(readCookie(`${SESSION_COOKIE}=%E0%A4%A`, SESSION_COOKIE), undefined);
    assert.equal(readCookie(`x${SESSION_COOKIE}=nope`, SESSION_COOKIE), undefined);
  });

  test('while web and api are different sites: HttpOnly, Secure, SameSite=None and Partitioned, on /api/auth only', () => {
    const expires = new Date('2027-01-20T00:00:00Z');
    assert.deepEqual(sessionCookieOptions({ sameSite: 'none' }, expires), {
      httpOnly: true, secure: true, sameSite: 'none', partitioned: true, path: '/api/auth', expires,
    });
  });

  test('once they share a domain: SameSite=Lax on the parent domain, not partitioned', () => {
    assert.deepEqual(sessionCookieOptions({ sameSite: 'lax', domain: '.example.org' }), {
      httpOnly: true, secure: true, sameSite: 'lax', path: '/api/auth', domain: '.example.org',
    });
  });
});
