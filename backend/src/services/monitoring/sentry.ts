/**
 * Sentry for api (specs/014-monitoring FR-2, FR-3). `@sentry/node` is imported only when SENTRY_DSN is set, so without it
 * nothing is loaded and nothing is sent. Every event is scrubbed (scrub.ts) before it leaves.
 *
 * Errors: uncaught exceptions and unhandled rejections come from Sentry's default integrations; errors that reach
 * Express's error handler are passed to `reportError` there. Alerts (the stale-data check) use `reportAlert`.
 * No tracing: `tracesSampleRate` is left unset.
 */
import { safeErrorText } from '../../utils/safe-error.js';
import type { MonitoringConfig } from './config.js';
import { scrubBreadcrumb, scrubEvent, type ScrubbableEvent } from './scrub.js';

type SentryModule = typeof import('@sentry/node');

let sentry: SentryModule | null = null;

/** The options passed to `Sentry.init`. Separate so a test can check them without a DSN. */
export function sentryOptions(settings: NonNullable<MonitoringConfig['sentry']>) {
  return {
    dsn: settings.dsn,
    release: settings.release,
    environment: settings.environment,
    // Collect nothing about the visitor or the payloads; scrubEvent is the second lock.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    },
    includeLocalVariables: false,
    // No console breadcrumbs: a log line can quote a URL or a visitor's input. scrubBreadcrumb drops any that arrive.
    integrations: <I extends { name: string }>(defaults: I[]) => defaults.filter((integration) => integration.name !== 'Console'),
    beforeSend: <E extends ScrubbableEvent>(event: E) => scrubEvent(event),
    beforeBreadcrumb: <B extends Record<string, unknown>>(breadcrumb: B) => scrubBreadcrumb(breadcrumb),
  };
}

/**
 * Starts Sentry when it has a DSN. Never throws: a package that fails to load (an older Node) is logged and the API
 * starts without it. `load` is for tests.
 */
export async function initSentry(
  settings: MonitoringConfig['sentry'],
  load: () => Promise<SentryModule> = () => import('@sentry/node'),
): Promise<boolean> {
  if (!settings) return false;
  try {
    const module = await load();
    module.init(sentryOptions(settings) as Parameters<SentryModule['init']>[0]);
    sentry = module;
    console.log(`🛰️  Sentry on (environment ${settings.environment}, release ${settings.release ?? 'not set'})`);
    return true;
  } catch (error) {
    console.warn('⚠️  Sentry could not start; continuing without it:', safeErrorText(error));
    sentry = null;
    return false;
  }
}

export function sentryEnabled(): boolean {
  return sentry !== null;
}

/** For tests: drop the loaded module. */
export function resetSentryForTests(module: SentryModule | null = null): void {
  sentry = module;
}

export interface ErrorContext {
  method?: string;
  /** The route pattern or path, without the query string. */
  route?: string;
  [key: string]: string | number | boolean | undefined;
}

/** Sends an error to Sentry when it's on. Does nothing otherwise; the caller still logs it. */
export function reportError(error: unknown, context: ErrorContext = {}): void {
  if (!sentry) return;
  const module = sentry;
  module.withScope((scope) => {
    for (const [key, value] of Object.entries(context)) if (value !== undefined) scope.setTag(key, String(value));
    module.captureException(error);
  });
}

/**
 * An operational alert: always a `console.error` line, and a Sentry message (level error, tag `alert`) when Sentry is on.
 * `key` groups repeats of the same alert into one Sentry issue.
 */
export function reportAlert(key: string, message: string, details: Record<string, string | number | null> = {}): void {
  console.error(`🚨 ${message}`, details);
  if (!sentry) return;
  const module = sentry;
  module.withScope((scope) => {
    scope.setTag('alert', key);
    scope.setFingerprint(['alert', key]);
    scope.setContext('alert', details);
    module.captureMessage(message, 'error');
  });
}

/** Waits for queued events to be sent, for scripts that exit right after. */
export async function flushSentry(timeoutMs = 5000): Promise<boolean> {
  return sentry ? sentry.flush(timeoutMs) : true;
}
