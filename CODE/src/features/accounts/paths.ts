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

/**
 * The sign-in page, remembering the address that was asked for. The hash stays a hash: a screen may keep there what it
 * promises never to send to a server (Your map's picks), and `next` is sent.
 */
export function loginPath({ pathname, search = "", hash = "" }: { pathname: string; search?: string; hash?: string }): string {
  const next = `${pathname}${search}`;
  return `${LOGIN_PATH}${next === "/" ? "" : `?next=${encodeURIComponent(next)}`}${hash}`;
}

/** Where the sign-in page leads: its `next` and its own hash, as `loginPath` left them. */
export function nextFrom({ search, hash }: { search: string; hash: string }): string {
  const next = new URLSearchParams(search).get("next") ?? "/";
  return safeNext(next.includes("#") ? next : `${next}${hash}`);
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
