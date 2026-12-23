/**
 * Scrubs an error report before it leaves the server (specs/014-monitoring FR-3, constitution VII).
 *
 * Nothing about the visitor is sent: no request body, cookies, headers, IP address or user. Query strings and fragments
 * come off every URL, because ours can carry search text and the FEC client puts its API key in the query string.
 * Secrets are masked wherever they still appear in text (an error message quoting a URL, a header or a setting): the
 * configured ones by their exact value, others by their shape. The logs use the same function (utils/safe-error.ts).
 * The types are structural, so this file does not depend on Sentry's.
 */

const SECRET_PARAM = /([?&;]|\b)(api[_-]?key|apikey|key|token|access[_-]?token|auth|password|passwd|secret|signature|sig)=([^&\s"'#;]+)/gi;
/** The same names at the end of a longer one, as settings are written: ANTHROPIC_API_KEY=... `key` alone is left out, so sort_key=name stays. */
const SECRET_SETTING = /((?:api|private|access)[_-]?key|token|password|passwd|secret)=([^&\s"'#;]+)/gi;
/** A quoted value after such a name, in JSON or in code. Prose such as "Invalid token: expired" has no quotes, so it stays. */
const SECRET_FIELD = /((?:api|private|access)[_-]?key|token|password|passwd|secret|authorization|cookie|signature)(\\?["']?\s{0,3}[:=]\s{0,3}\\?)("[^"]{4,}|'[^']{4,})/gi;
const PRIVATE_KEY = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,30}PRIVATE KEY-----|$)/g;
/** The user name and password in a URL. Only up to the first slash, so https://example.com/@name stays. */
const URL_LOGIN = /(?<=:\/\/)[^\s/"'<>]+@/g;
/** Quoted, a token ends at the quote: one pasted with a line break in it is still one token. */
const BEARER_QUOTED = /(["'])Bearer\s[^"']+/gi;
/** An Authorization or API key header. The digit keeps ordinary words after "bearer" and "basic". */
const BEARER = /\b(bearer\s{1,3}|basic\s{1,3}(?![\w+/]*[-.])|(?:api|private|access)[_-]?key\s{0,2}:\s{0,3})(?=[\w.~+/=-]{0,200}\d)[\w.~+/=-]{12,}/gi;
/** Keys that say whose they are: Apify, Anthropic, GitHub, AWS, Google, and signed web tokens. */
const KNOWN_KEYS = /apify_api_\w+|sk-ant-[\w-]+|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bAKIA[A-Z0-9]{16}\b|\bAIza[\w-]{35}|(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]*)?/g;

const REMOVED = '[redacted]';
/** Settings whose value is a secret, by name, so a new one is covered without a change here. */
const SECRET_NAME = /(_KEY|_TOKEN|_SECRET|_KEY_ID|PASSWORD|DATABASE_URL|_KEY_PATH)$/;
/** A shorter value could be an ordinary word, and removing it would spoil the text. */
const MIN_SECRET_LENGTH = 8;

/** The values of the configured secrets, longest first. A key of several lines is also listed line by line, since an error may quote part of it. */
function configuredSecrets(settings: NodeJS.ProcessEnv): string[] {
  const values = Object.entries(settings).flatMap(([name, value]) => {
    const secret = SECRET_NAME.test(name) ? value?.trim() : undefined;
    return secret ? [secret, ...secret.split(/\\n|\s+/).filter((line) => line.length >= 16)] : [];
  });
  return [...new Set(values)].filter((value) => value.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length);
}

/**
 * Removes secrets from free text: the exact values of the configured ones, then anything that looks like one.
 * `settings` is process.env rather than config/env.ts, because this also runs before those settings are checked.
 */
export function maskSecrets(text: string, settings: NodeJS.ProcessEnv = process.env): string {
  return configuredSecrets(settings).reduce((rest, secret) => rest.replaceAll(secret, REMOVED), text)
    .replace(PRIVATE_KEY, REMOVED)
    .replace(URL_LOGIN, `${REMOVED}@`)
    .replace(BEARER_QUOTED, (_match, quote: string) => `${quote}Bearer ${REMOVED}`)
    .replace(BEARER, (_match, lead: string) => `${lead}${REMOVED}`)
    .replace(KNOWN_KEYS, REMOVED)
    .replace(SECRET_FIELD, (_match, name: string, between: string, value: string) => `${name}${between}${value[0]}${REMOVED}`)
    .replace(SECRET_PARAM, (_match, lead: string, name: string) => `${lead}${name}=${REMOVED}`)
    .replace(SECRET_SETTING, (_match, name: string) => `${name}=${REMOVED}`);
}

/** Removes the query string and fragment from every URL or path inside free text (a log line, an error message). */
export function stripUrlsInText(text: string): string {
  // Word by word: one pattern for the whole text gets slow on a long run of slashes.
  return text.replace(/\S+/g, (word) => {
    const slash = word.indexOf('/');
    const cut = slash === -1 ? -1 : word.slice(slash).search(/[?#]/);
    return cut === -1 ? word : word.slice(0, slash + cut);
  });
}

/** Text that may quote a URL: secrets masked, then query strings and fragments removed. In that order, since a password can hold a "#" or "?". */
export function scrubText(text: string): string {
  return stripUrlsInText(maskSecrets(text));
}

/** Deep enough for what we attach to an event. Anything deeper is dropped, which also ends a loop. */
const MAX_DEPTH = 6;
const SECRET_FIELD_NAME = /(api|private|access)[_-]?key|token|password|passwd|secret|authorization|cookie|signature/i;

/** The same for every string inside a value. A field named like a secret loses its value whatever it is. */
function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  if (depth >= MAX_DEPTH) return '[too deep]';
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key, SECRET_FIELD_NAME.test(key) && typeof item === 'string' ? REMOVED : scrubValue(item, depth + 1),
  ]));
}

/** The URL without its query string or fragment. Works on absolute and relative URLs. */
export function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

interface ScrubbableRequest {
  url?: string;
  method?: string;
  data?: unknown;
  cookies?: unknown;
  headers?: unknown;
  query_string?: unknown;
  env?: unknown;
  [key: string]: unknown;
}

interface ScrubbableBreadcrumb {
  message?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ScrubbableEvent {
  message?: string;
  request?: ScrubbableRequest;
  user?: unknown;
  breadcrumbs?: ScrubbableBreadcrumb[];
  exception?: { values?: Array<{ value?: string; [key: string]: unknown }> };
  logentry?: { message?: string; formatted?: string; params?: unknown[]; [key: string]: unknown };
  [key: string]: unknown;
}

const URL_KEYS = ['url', 'to', 'from', 'http.url', 'http.query', 'http.fragment'];

/** Null drops the breadcrumb. Console breadcrumbs are always dropped: a log line can quote a URL or a visitor's input. */
export function scrubBreadcrumb<B extends ScrubbableBreadcrumb>(breadcrumb: B): B | null {
  if (breadcrumb.category === 'console') return null;
  const out = { ...breadcrumb };
  if (typeof out.message === 'string') out.message = scrubText(out.message);
  if (out.data) {
    const data: Record<string, unknown> = { ...out.data };
    // Console arguments, in case one arrives under another category.
    delete data.arguments;
    for (const key of URL_KEYS) {
      if (key === 'http.query' || key === 'http.fragment') delete data[key];
      else if (typeof data[key] === 'string') data[key] = stripQuery(data[key] as string);
    }
    // Request and response bodies never belong in a breadcrumb.
    delete data.body;
    delete data.request_body;
    delete data.response_body;
    out.data = scrubValue(data) as Record<string, unknown>;
  }
  return out;
}

export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  const out: ScrubbableEvent = { ...event };
  if (out.request) {
    // Keep only what says which route failed.
    out.request = {
      ...(out.request.method ? { method: out.request.method } : {}),
      ...(typeof out.request.url === 'string' ? { url: stripQuery(out.request.url) } : {}),
    };
  }
  delete out.user;
  if (typeof out.message === 'string') out.message = scrubText(out.message);
  if (out.logentry) {
    out.logentry = { ...out.logentry };
    if (typeof out.logentry.message === 'string') out.logentry.message = scrubText(out.logentry.message);
    if (typeof out.logentry.formatted === 'string') out.logentry.formatted = scrubText(out.logentry.formatted);
    delete out.logentry.params;
  }
  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((value) => (typeof value.value === 'string' ? { ...value, value: scrubText(value.value) } : value)),
    };
  }
  for (const field of ['extra', 'contexts', 'tags']) if (out[field]) out[field] = scrubValue(out[field]);
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb).filter((crumb): crumb is ScrubbableBreadcrumb => crumb !== null);
  return out as E;
}
