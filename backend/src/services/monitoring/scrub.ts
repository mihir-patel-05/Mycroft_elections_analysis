/**
 * Scrubs an error report before it leaves the server (specs/014-monitoring FR-3, constitution VII).
 *
 * Nothing about the visitor is sent: no request body, cookies, headers, IP address or user. Query strings and fragments
 * come off every URL, because ours can carry search text and the FEC client puts its API key in the query string.
 * Parameters named like secrets are masked wherever they still appear in text (an error message quoting a URL).
 * The types are structural, so this file does not depend on Sentry's.
 */

const SECRET_PARAM = /([?&;]|\b)(api[_-]?key|apikey|key|token|access[_-]?token|auth|password|passwd|secret|signature|sig)=([^&\s"'#;]+)/gi;

/** Masks the values of secret-looking `name=value` pairs in free text. */
export function maskSecrets(text: string): string {
  return text.replace(SECRET_PARAM, (_match, lead: string, name: string) => `${lead}${name}=[redacted]`);
}

/** Removes the query string and fragment from every URL or path inside free text (a log line, an error message). */
export function stripUrlsInText(text: string): string {
  return text.replace(/((?:https?:\/\/|\/)[^\s?#]*)[?#][^\s]*/g, '$1');
}

/** Text that may quote a URL: query strings and fragments removed, then secret-looking pairs masked. */
export function scrubText(text: string): string {
  return maskSecrets(stripUrlsInText(text));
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
    out.data = data;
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
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb).filter((crumb): crumb is ScrubbableBreadcrumb => crumb !== null);
  return out as E;
}
