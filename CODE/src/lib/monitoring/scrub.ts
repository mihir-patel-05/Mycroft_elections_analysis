/**
 * Scrubs error reports and analytics before they leave the browser (specs/014-monitoring FR-3, FR-5; constitution VII).
 * Query strings and fragments come off every URL, because ours can carry search text and selections. Nothing about
 * the visitor is sent: no headers, cookies or user. Parameters named like secrets are masked in any remaining text.
 * The types are structural, so this file does not load Sentry.
 */

const SECRET_PARAM = /([?&;]|\b)(api[_-]?key|apikey|key|token|access[_-]?token|auth|password|passwd|secret|signature|sig)=([^&\s"'#;]+)/gi;

export function maskSecrets(text: string): string {
  return text.replace(SECRET_PARAM, (_match, lead: string, name: string) => `${lead}${name}=[redacted]`);
}

/** The URL without its query string or fragment. Works on absolute and relative URLs. */
export function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

interface Breadcrumb {
  message?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ScrubbableEvent {
  message?: string;
  request?: { url?: string; [key: string]: unknown };
  user?: unknown;
  breadcrumbs?: Breadcrumb[];
  exception?: { values?: Array<{ value?: string; [key: string]: unknown }> };
  [key: string]: unknown;
}

const URL_KEYS = ["url", "from", "to"];

export function scrubBreadcrumb<B extends Breadcrumb>(breadcrumb: B): B {
  const out = { ...breadcrumb };
  if (typeof out.message === "string") out.message = maskSecrets(out.message);
  if (out.data) {
    const data: Record<string, unknown> = { ...out.data };
    for (const key of URL_KEYS) if (typeof data[key] === "string") data[key] = stripQuery(data[key] as string);
    delete data["http.query"];
    delete data["http.fragment"];
    delete data.body;
    out.data = data;
  }
  return out;
}

export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  const out: ScrubbableEvent = { ...event };
  // The page address only: no headers (user agent, referrer), cookies or query string.
  if (out.request) out.request = typeof out.request.url === "string" ? { url: stripQuery(out.request.url) } : {};
  delete out.user;
  if (typeof out.message === "string") out.message = maskSecrets(out.message);
  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((value) => (typeof value.value === "string" ? { ...value, value: maskSecrets(value.value) } : value)),
    };
  }
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb);
  return out as E;
}
