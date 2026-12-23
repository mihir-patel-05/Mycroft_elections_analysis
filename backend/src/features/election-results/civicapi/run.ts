/**
 * Starts the civicAPI loop with the environment's settings, in the results-ingestor service or
 * (Testing only) inside api. Each cycle starts `RESULTS_POLL_INTERVAL_SECONDS` after the last one
 * started, or right away when a cycle ran long. `stop()` finishes the current cycle and returns.
 */
import type { PrismaClient } from '@prisma/client';
import { env } from '../../../config/env.js';
import { reportAlert } from '../../../services/monitoring/sentry.js';
import { CivicApiClient } from './client.js';
import { artifactStoreFromSettings } from '../artifact-store.js';
import { CivicApiIngestor, type FinalsFilter, type FinalsReport, type IngestorOptions } from './ingestor.js';
import { CIVICAPI_PARSER_VERSION } from './parser.js';
import { plainText } from '../../../utils/provider-text.js';
import { logError } from '../../../utils/safe-error.js';

/** Room for a call in every race. */
const MAX_LOG_LINE = 50_000;

/** The bucket settings that are missing while others are set: documents then go to this container's disk, which a deploy wipes. */
export function missingBucketSettings(settings: Record<string, string | undefined>): string[] {
  const missing = ['RESULTS_ARTIFACT_BUCKET', 'RESULTS_ARTIFACT_BUCKET_ENDPOINT', 'RESULTS_ARTIFACT_BUCKET_ACCESS_KEY_ID', 'RESULTS_ARTIFACT_BUCKET_SECRET_ACCESS_KEY'].filter((name) => !settings[name]);
  return missing.length < 4 ? missing : [];
}

export function ingestorOptionsFromEnv(overrides: Partial<IngestorOptions> = {}): IngestorOptions {
  return {
    cycle: 2026,
    senateAggregateId: env.CIVICAPI_SENATE_RACE_ID,
    houseAggregateId: env.CIVICAPI_HOUSE_RACE_ID,
    intervalSeconds: env.RESULTS_POLL_INTERVAL_SECONDS,
    acceptTestData: env.CIVICAPI_ACCEPT_TEST_DATA,
    artifactDir: env.RESULTS_RAW_ARTIFACT_DIR,
    artifactStore: artifactStoreFromSettings({
      bucket: env.RESULTS_ARTIFACT_BUCKET, endpoint: env.RESULTS_ARTIFACT_BUCKET_ENDPOINT, region: env.RESULTS_ARTIFACT_BUCKET_REGION,
      accessKeyId: env.RESULTS_ARTIFACT_BUCKET_ACCESS_KEY_ID, secretAccessKey: env.RESULTS_ARTIFACT_BUCKET_SECRET_ACCESS_KEY,
    }) ?? undefined,
    parserVersion: env.RESULTS_PARSER_VERSION === 'unconfigured' ? CIVICAPI_PARSER_VERSION : env.RESULTS_PARSER_VERSION,
    tierA: {
      enabled: env.CIVICAPI_TIER_A_ENABLED,
      max: env.CIVICAPI_TIER_A_MAX,
      override: env.CIVICAPI_TIER_A_RACES,
      asOf: env.CIVICAPI_TIER_A_AS_OF,
      detailMinIntervalSeconds: env.CIVICAPI_DETAIL_MIN_INTERVAL_SECONDS,
      detailRefreshSeconds: env.CIVICAPI_DETAIL_REFRESH_SECONDS,
      detailRps: env.CIVICAPI_DETAIL_RPS,
    },
    ...overrides,
  };
}

export function civicClientFromEnv(fetchImpl?: typeof fetch) {
  return new CivicApiClient({
    baseUrl: env.CIVICAPI_BASE_URL,
    timeoutMs: env.CIVICAPI_TIMEOUT_MS,
    maxRps: env.CIVICAPI_MAX_RPS,
    // On Nov 3 civicAPI answered many requests with a 502 within a second and the next try often worked,
    // so fast failures get up to 4 tries; none starts after 25 s, so a slow request still ends near 45 s.
    attempts: 4,
    retryWindowMs: 25_000,
    userAgent: `VoteInformed results-ingestor (+https://civicapi.org attribution${env.CIVICAPI_CONTACT ? `; ${env.CIVICAPI_CONTACT}` : ''})`,
    fetchImpl,
  });
}

/** One line for the log, for a cycle or a finals pass. */
function logReport(result: Awaited<ReturnType<CivicApiIngestor['cycle']>>) {
  const calls = result.calls.length > 0 ? ` · calls: ${result.calls.join('; ')}` : '';
  // The message and calls hold names and issues from the feed, which must not start a log line of their own.
  console.log(plainText(`[civicapi] ${result.status}: ${result.message}${result.details ? ` · ${result.details} detail requests` : ''} · ${result.durationMs} ms${calls}`, MAX_LOG_LINE));
}

/** One finals pass with the environment's settings (#136): the worker's `--finals-once` and the admin's state pass. */
export async function runFinalsPass(db: PrismaClient, filter: FinalsFilter = {}, fetchImpl?: typeof fetch): Promise<FinalsReport> {
  const ingestor = new CivicApiIngestor(db, civicClientFromEnv(fetchImpl), ingestorOptionsFromEnv());
  const result = await ingestor.finalsPass(filter);
  logReport(result);
  return result;
}

export function startIngestorLoop(db: PrismaClient, options: { fetchImpl?: typeof fetch; onCycle?: () => void; maxCycles?: number; overrides?: Partial<IngestorOptions> } = {}) {
  const settings = ingestorOptionsFromEnv(options.overrides);
  // After election night: every race's detail document every CIVICAPI_FINALS_INTERVAL_MINUTES, until CIVICAPI_FINALS_UNTIL.
  const finals = env.CIVICAPI_FINALS_MODE;
  const intervalMs = finals ? env.CIVICAPI_FINALS_INTERVAL_MINUTES * 60_000 : settings.intervalSeconds * 1000;
  const ingestor = new CivicApiIngestor(db, civicClientFromEnv(options.fetchImpl), settings);
  const missing = missingBucketSettings(process.env);
  if (missing.length > 0) reportAlert('results-bucket-incomplete', 'The results document bucket is only partly set up, so source documents go to a disk that a deploy wipes', { missing: missing.join(', ') });
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let wake: (() => void) | null = null;
  let cycles = 0;
  const done = (async () => {
    console.log(finals
      ? `[civicapi] Results ingestor started in finals mode: every race's detail every ${env.CIVICAPI_FINALS_INTERVAL_MINUTES} min until ${env.CIVICAPI_FINALS_UNTIL?.toISOString() ?? 'stopped'}; documents to ${settings.artifactStore?.describe ?? `disk ${settings.artifactDir}`}`
      : `[civicapi] Results ingestor started: every ${settings.intervalSeconds}s, test data ${settings.acceptTestData ? 'ACCEPTED (rehearsal)' : 'held back'}`);
    while (!stopped) {
      const started = Date.now();
      if (finals && env.CIVICAPI_FINALS_UNTIL && started >= env.CIVICAPI_FINALS_UNTIL.getTime()) {
        console.log(`[civicapi] Finals mode ended (CIVICAPI_FINALS_UNTIL ${env.CIVICAPI_FINALS_UNTIL.toISOString()}); no more passes`);
        break;
      }
      try {
        logReport(finals ? await ingestor.finalsPass() : await ingestor.cycle());
      } catch (error) {
        logError('[civicapi] Cycle failed:', error);
      }
      options.onCycle?.();
      if (options.maxCycles && ++cycles >= options.maxCycles) break;
      const wait = Math.max(intervalMs - (Date.now() - started), 1000);
      await new Promise<void>((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, wait);
      });
    }
  })();
  return {
    ingestor,
    done,
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      wake?.();
      await done;
    },
  };
}
