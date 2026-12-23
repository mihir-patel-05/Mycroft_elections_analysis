import { defineConfig, devices } from '@playwright/test';
import { apiUrl, ports, webUrl } from './env';

/**
 * Smoke tests of the built API and the built web app, running together against a real database.
 *
 * They start `backend/dist/server.js` and `vite preview` of `CODE/dist`, so build both first. The web
 * build must be given the same API address, because Vite inlines VITE_API_URL:
 *
 *   docker compose up -d db polls-db
 *   cd backend && npm ci && npm run build
 *   export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/midterms2026
 *   export POLLS_DATABASE_URL=postgresql://postgres:postgres@localhost:5434/polls2026
 *   npm run prisma:deploy
 *   npx prisma db execute --file prisma/fixtures/day0-provider-neutral.mock.sql --url "$DATABASE_URL"
 *   cd ../CODE && npm ci
 *   VITE_API_URL=http://127.0.0.1:3001 VITE_FEATURE_WAR_ROOM=true VITE_FEATURE_NEWS=true \
 *     VITE_FEATURE_ELECTION_DASHBOARD=true VITE_RESULTS_PROVIDER_MOCK_ENABLED=true npm run build
 *   cd ../e2e && npm ci && npx playwright install chromium && npm test
 *
 * The tests expect databases that hold the migrations and the fictional day 0 fixture, and nothing else.
 */
const databaseUrl = process.env.DATABASE_URL;
const pollsDatabaseUrl = process.env.POLLS_DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must point at a migrated database that holds the day 0 fixture');
if (!pollsDatabaseUrl) throw new Error('POLLS_DATABASE_URL must point at a migrated, empty polls database');

// Nothing listens on port 9, so a request to an outside provider fails at once. The tests then see
// how the API behaves with every provider down, and a run never depends on someone else's uptime.
const unreachable = 'http://127.0.0.1:9';

export default defineConfig({
  testDir: './tests',
  // One API process and one database are shared, and the API rate-limits by IP.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: webUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      command: 'node dist/server.js',
      cwd: '../backend',
      url: `${apiUrl}/api/health/ready`,
      timeout: 60_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        // Production mode, as deployed: no development CORS origins and no error details in responses.
        NODE_ENV: 'production',
        PORT: String(ports.api),
        DATABASE_URL: databaseUrl,
        POLLS_DATABASE_URL: pollsDatabaseUrl,
        POLLS_ENABLED: 'true',
        // The sync routes fail closed without a key; with one, a wrong key is 401.
        SYNC_API_KEY: 'e2e-only-sync-key',
        RESEARCHER_JWT_SECRET: 'e2e-only-researcher-secret-0123456789abcdef',
        FRONTEND_URL: webUrl,
        // Serve the fictional fixture through the results API.
        FEATURE_ELECTION_DASHBOARD: 'true',
        RESULTS_PROVIDER_MOCK_ENABLED: 'true',
        // Production refuses made-up results unless a test site asks for them by name.
        ALLOW_MADE_UP_RESULTS: 'true',
        // No background jobs that write to the database or call a provider on a timer.
        BALLOT_SYNC_ENABLED: 'false',
        KALSHI_SETTLEMENTS_ENABLED: 'false',
        KALSHI_LIVE_ENABLED: 'false',
        NEWS_ENABLED: 'false',
        RESULTS_INGESTOR_ENABLED: 'false',
        // No provider keys, so no scheduled sync starts.
        FEC_API_KEY: '',
        FRED_API_KEY: '',
        EIA_API_KEY: '',
        CENSUS_API_KEY: '',
        GEOCODIO_API_KEY: '',
        ANTHROPIC_API_KEY: '',
        KALSHI_REST_URL: `${unreachable}/trade-api/v2`,
        CIVICAPI_BASE_URL: `${unreachable}/api/v2`,
        VOTEHUB_API_BASE_URL: unreachable,
        FEC_API_BASE_URL: `${unreachable}/v1`,
        CENSUS_API_BASE_URL: `${unreachable}/data`,
        FRED_API_BASE_URL: `${unreachable}/fred`,
        EIA_API_BASE_URL: `${unreachable}/v2`,
        GEOCODIO_API_BASE_URL: `${unreachable}/v2`,
      },
    },
    {
      name: 'web',
      command: `npx vite preview --host 127.0.0.1 --port ${ports.web} --strictPort`,
      cwd: '../CODE',
      url: webUrl,
      timeout: 60_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
