/**
 * Imported first by server.ts: starts Sentry when SENTRY_DSN is set (specs/014-monitoring), so errors thrown while
 * the rest of the API loads are caught too. Without a DSN this loads nothing.
 */
import { readMonitoringConfig } from './services/monitoring/config.js';
import { initSentry } from './services/monitoring/sentry.js';

const config = readMonitoringConfig();
for (const problem of config.problems) console.warn(`⚠️  Monitoring setting ignored: ${problem}`);
await initSentry(config.sentry);
