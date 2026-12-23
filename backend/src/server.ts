// First: Sentry, when SENTRY_DSN is set (specs/014-monitoring).
import './instrument.js';
import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';
import { initializeScheduler } from './jobs/scheduler.js';
import { releaseHeldSyncLeases } from './services/sync-lock.service.js';
import { kalshiLiveFeed } from './services/kalshi/live-feed.js';
import { logError } from './utils/safe-error.js';

// Start server
const startServer = async () => {
  const port = env.PORT;

  // Start listening independently from database readiness. Kubernetes/Railway
  // and Docker can now distinguish a live process from a ready dependency via
  // /api/health (503 until PostgreSQL becomes reachable).
  app.listen(port, () => {
    console.log(`\n🚀 Server is running on port ${port}`);
    console.log(`📡 Environment: ${env.NODE_ENV}`);
    console.log(`🔗 API available at: http://localhost:${port}/api`);
    console.log(`📊 Health check: http://localhost:${port}/api/health\n`);
  });

  initializeScheduler();
  void kalshiLiveFeed.start().catch((error) => logError('❌ Kalshi live feed failed to start:', error));
  // Testing only, until the results-ingestor service exists: the civicAPI loop inside api (one replica).
  if (env.RESULTS_INGESTOR_ENABLED && env.RESULTS_INGESTOR_IN_PROCESS) {
    void import('./features/election-results/civicapi/run.js')
      .then(({ startIngestorLoop }) => startIngestorLoop(prisma))
      .catch((error) => logError('❌ civicAPI results ingestor failed to start:', error));
  }

  try {
    await prisma.$connect();
    console.log('✅ Database connected successfully');
  } catch (error) {
    logError('⚠️  Database unavailable at startup; health endpoint will report 503:', error);
  }
};

// Express 4 does not catch rejected async handlers, and Node exits on an unhandled
// rejection by default. Log it instead, so one bad request cannot take the API down.
process.on('unhandledRejection', (reason) => {
  console.error('❌ Unhandled promise rejection:', reason);
});

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Shutting down gracefully...');
  kalshiLiveFeed.stop();
  await kalshiLiveFeed.flushTicks();
  await releaseHeldSyncLeases();
  await prisma.$disconnect();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n🛑 Shutting down gracefully...');
  kalshiLiveFeed.stop();
  await kalshiLiveFeed.flushTicks();
  await releaseHeldSyncLeases();
  await prisma.$disconnect();
  process.exit(0);
});

// Start the server
startServer();
