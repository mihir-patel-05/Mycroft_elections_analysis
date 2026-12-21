/**
 * Sentry for web (specs/014-monitoring FR-4). `@sentry/react` is imported lazily and only when VITE_SENTRY_DSN is set
 * (a DSN is public), so a build without it carries none of Sentry and sends nothing. Errors caught before the chunk
 * arrives wait in a short queue.
 *
 * Release and environment: VITE_SENTRY_RELEASE and VITE_SENTRY_ENVIRONMENT, which vite.config.ts fills from Railway's
 * RAILWAY_GIT_COMMIT_SHA and RAILWAY_ENVIRONMENT_NAME at build time when they're not set.
 */
import { scrubBreadcrumb, scrubEvent, type ScrubbableEvent } from "./scrub";

type SentryModule = typeof import("./sentry-sdk");

export interface SentrySettings {
  dsn: string | undefined;
  release: string | undefined;
  environment: string;
}

export const QUEUE_LIMIT = 10;

const blank = (value: string | undefined) => (value && value.trim() ? value.trim() : undefined);

export function sentrySettings(raw: { dsn?: string; release?: string; environment?: string; mode?: string }): SentrySettings {
  return {
    dsn: blank(raw.dsn),
    release: blank(raw.release),
    environment: blank(raw.environment) ?? blank(raw.mode) ?? "production",
  };
}

/** The options passed to `Sentry.init`: no tracing, no replay, nothing about the visitor. */
export function browserSentryOptions(settings: SentrySettings & { dsn: string }) {
  return {
    dsn: settings.dsn,
    release: settings.release,
    environment: settings.environment,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    // No console breadcrumbs (SDK 11 records them in its "Console" integration): a log line can quote a request URL,
    // and a URL can hold an address (specs/014-monitoring FR-3). scrubBreadcrumb drops any that still arrive.
    integrations: <I extends { name: string }>(defaults: I[]) => defaults.filter((integration) => integration.name !== "Console"),
    beforeSend: <E extends ScrubbableEvent>(event: E) => scrubEvent(event),
    beforeBreadcrumb: <B extends Record<string, unknown>>(breadcrumb: B) => scrubBreadcrumb(breadcrumb),
  };
}

type Report = { error: unknown; componentStack?: string };

export function createSentryReporter(settings: SentrySettings, load: () => Promise<SentryModule> = () => import("./sentry-sdk")) {
  let sentry: SentryModule | null = null;
  let started: Promise<boolean> | null = null;
  const queue: Report[] = [];

  const send = (module: SentryModule, { error, componentStack }: Report) => {
    module.withScope((scope) => {
      if (componentStack) scope.setContext("react", { componentStack });
      module.captureException(error);
    });
  };

  return {
    /** Loads and starts Sentry once. Resolves false when there's no DSN or the chunk fails to load. */
    start(): Promise<boolean> {
      if (started) return started;
      const { dsn } = settings;
      if (!dsn) return (started = Promise.resolve(false));
      started = load()
        .then((module) => {
          module.init(browserSentryOptions({ ...settings, dsn }) as Parameters<SentryModule["init"]>[0]);
          sentry = module;
          for (const report of queue.splice(0)) send(module, report);
          return true;
        })
        .catch((error) => {
          console.warn("[monitoring] Sentry could not load", error);
          queue.length = 0;
          return false;
        });
      return started;
    },
    /** Reports an error when Sentry is on; queues up to QUEUE_LIMIT while it loads; otherwise does nothing. */
    report(error: unknown, componentStack?: string): void {
      if (!settings.dsn) return;
      if (sentry) send(sentry, { error, componentStack });
      else if (queue.length < QUEUE_LIMIT) queue.push({ error, componentStack });
    },
    queued: () => queue.length,
  };
}

// Each name written out in full, so check:build-args and the bundle scan see it.
const reporter = createSentryReporter(
  sentrySettings({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    release: import.meta.env.VITE_SENTRY_RELEASE,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT,
    mode: import.meta.env.MODE,
  }),
);

export const startSentry = reporter.start;
export const reportError = reporter.report;
