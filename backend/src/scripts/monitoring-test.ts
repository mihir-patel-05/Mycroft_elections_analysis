#!/usr/bin/env tsx
/**
 * Sends one test error and one test alert to Sentry, to check that SENTRY_DSN works (specs/014-monitoring, owner
 * step 5). Needs no database.
 *
 *   SENTRY_DSN=https://...@....ingest.sentry.io/... npm run monitoring:test
 */
import 'dotenv/config';
import { readMonitoringConfig } from '../services/monitoring/config.js';
import { flushSentry, initSentry, reportAlert, reportError } from '../services/monitoring/sentry.js';

async function main() {
  const config = readMonitoringConfig();
  if (!config.sentry) {
    console.error('SENTRY_DSN is not set, so there is nothing to test.');
    process.exit(1);
  }
  if (!(await initSentry(config.sentry))) process.exit(1);
  // Count the events Sentry accepted; flushing alone only says the queue is empty.
  const { getClient } = await import('@sentry/node');
  let accepted = 0;
  getClient()?.on('afterSendEvent', (_event, response) => {
    if (response.statusCode !== undefined && response.statusCode >= 200 && response.statusCode < 300) accepted += 1;
    else console.error(`Sentry answered ${response.statusCode ?? 'nothing'}`);
  });
  reportError(new Error('Mycroft monitoring test: this error was sent on purpose'), { route: 'monitoring:test' });
  reportAlert('monitoring-test', 'Mycroft monitoring test: this alert was sent on purpose', { sentAt: new Date().toISOString() });
  await flushSentry(10_000);
  const ok = accepted === 2;
  console.log(ok ? '✅ Sentry accepted both. Look for two new issues in the project.' : `❌ Sentry accepted ${accepted} of 2; check the DSN and the network.`);
  process.exit(ok ? 0 : 1);
}

void main();
