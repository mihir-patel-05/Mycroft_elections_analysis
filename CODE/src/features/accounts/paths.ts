/** The sign-in page. */
export const LOGIN_PATH = "/login";

/**
 * Addresses that open without signing in (specs/015-google-sign-in, decision 2): the sign-in page, the trust pages and
 * `/data` (reserved until F-03 and F-05 build them), and the researcher pages, which keep their own login.
 */
const OPEN = [/^\/login\/?$/, /^\/privacy\/?$/, /^\/terms\/?$/, /^\/attribution\/?$/, /^\/data(\/|$)/, /^\/research(\/|$)/];

export function isOpenPath(pathname: string): boolean {
  return OPEN.some((pattern) => pattern.test(pathname));
}

/** The sign-in page, remembering the address that was asked for (path, query and hash). */
export function loginPath({ pathname, search = "", hash = "" }: { pathname: string; search?: string; hash?: string }): string {
  const next = `${pathname}${search}${hash}`;
  return next === "/" ? LOGIN_PATH : `${LOGIN_PATH}?next=${encodeURIComponent(next)}`;
}

/**
 * Where to go after signing in: `next` when it is an address on this site, otherwise home. A full URL, a
 * protocol-relative `//host`, a `/\host` that some browsers read as one, or the sign-in page itself all go home.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || raw.length > 2048) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  // Control characters and backslashes have no place in our addresses, and browsers strip or rewrite some of them.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return "/";
  const pathname = raw.split(/[?#]/)[0];
  if (/^\/login\/?$/.test(pathname)) return "/";
  return raw;
}
