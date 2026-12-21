/**
 * The only parts of @sentry/react that web uses. Loaded with import() by sentry.ts, so the rest of the SDK (replay,
 * feedback, tracing) is tree-shaken out of the chunk instead of kept by a namespace import.
 */
export { captureException, init, withScope } from "@sentry/react";
