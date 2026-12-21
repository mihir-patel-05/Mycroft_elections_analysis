/**
 * Cookieless page-view analytics with Umami (specs/014-monitoring FR-5; constitution VII). Nothing is added to the page
 * until VITE_UMAMI_WEBSITE_ID is set; a website ID is public.
 *
 * Query strings and fragments are never reported, by two locks: the tracker's own `data-exclude-search` and
 * `data-exclude-hash`, and a `data-before-send` hook that strips them from the page address and the referrer whatever
 * the tracker version does. Umami sets no cookies; `data-do-not-track` honours the browser's setting.
 */
import { stripQuery } from "./scrub";

export const DEFAULT_UMAMI_SCRIPT_URL = "https://cloud.umami.is/script.js";
/** The global the tracker calls before each send. It must exist before the script loads. */
export const BEFORE_SEND_NAME = "__mycroftUmamiBeforeSend";

export interface AnalyticsSettings {
  websiteId: string | undefined;
  scriptUrl: string;
  /** Hostnames to count; empty counts any. */
  domains: string[];
}

const blank = (value: string | undefined) => (value && value.trim() ? value.trim() : undefined);

export function analyticsSettings(raw: { websiteId?: string; scriptUrl?: string; domains?: string }): AnalyticsSettings {
  return {
    websiteId: blank(raw.websiteId),
    scriptUrl: blank(raw.scriptUrl) ?? DEFAULT_UMAMI_SCRIPT_URL,
    domains: (raw.domains ?? "").split(",").map((domain) => domain.trim()).filter(Boolean),
  };
}

type Payload = Record<string, unknown> & { url?: unknown; referrer?: unknown };

/** Umami's before-send hook: the same payload, with no query string or fragment in `url` or `referrer`. */
export function beforeSend(_type: string, payload: Payload): Payload {
  const out: Payload = { ...payload };
  if (typeof out.url === "string") out.url = stripQuery(out.url);
  if (typeof out.referrer === "string") out.referrer = stripQuery(out.referrer);
  return out;
}

interface DocumentLike {
  createElement(tag: "script"): { setAttribute(name: string, value: string): void; defer: boolean; src: string };
  head: { appendChild(node: unknown): unknown };
}

/** Adds the Umami script when a website ID is set. Returns whether it did. */
export function startAnalytics(
  settings: AnalyticsSettings,
  doc: DocumentLike = document,
  global: Record<string, unknown> = window as unknown as Record<string, unknown>,
): boolean {
  if (!settings.websiteId) return false;
  global[BEFORE_SEND_NAME] = beforeSend;
  const script = doc.createElement("script");
  script.defer = true;
  script.src = settings.scriptUrl;
  script.setAttribute("data-website-id", settings.websiteId);
  script.setAttribute("data-exclude-search", "true");
  script.setAttribute("data-exclude-hash", "true");
  script.setAttribute("data-do-not-track", "true");
  script.setAttribute("data-before-send", BEFORE_SEND_NAME);
  if (settings.domains.length > 0) script.setAttribute("data-domains", settings.domains.join(","));
  doc.head.appendChild(script);
  return true;
}

// Each name written out in full, so check:build-args and the bundle scan see it.
export const analyticsFromEnv = analyticsSettings({
  websiteId: import.meta.env.VITE_UMAMI_WEBSITE_ID,
  scriptUrl: import.meta.env.VITE_UMAMI_SCRIPT_URL,
  domains: import.meta.env.VITE_UMAMI_DOMAINS,
});
