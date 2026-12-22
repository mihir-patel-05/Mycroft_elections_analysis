/** One search for 2028 news with the environment's settings, under its own lease. Shared by the command and the schedule. */
import cron from 'node-cron';
import { AnthropicLabelClient } from '../../agents/election-news-labels.js';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { getPollsDb } from '../../config/polls-database.js';
import { ACTORS } from '../../services/news/actor-test.js';
import { ApifyNewsClient, parseInputOverrides } from '../../services/news/apify-client.js';
import { acquireSyncLease, releaseSyncLease, SyncAlreadyRunningError } from '../../services/sync-lock.service.js';
import { artifactStoreFromSettings, diskArtifactStore } from '../election-results/artifact-store.js';
import { fieldAnswer } from '../presidential-field/service.js';
import { NEWS_2028_LEASE_MS, syncElectionNews, waitForDailyCap, type ElectionNewsPlanOptions, type ElectionNewsSyncStats, type FieldRead } from './sync.js';

export const NEWS_2028_LEASE = 'news-2028';

/** The tested actor's own input and price, used unless APIFY_NEWS_INPUT_JSON gives another input. */
const testedActor = () => (env.APIFY_NEWS_INPUT_JSON?.trim() ? undefined : ACTORS.find(({ id }) => id === env.APIFY_NEWS_ACTOR_ID));

/** Why a run cannot start with the current settings, or null when it can. Names settings and never their values, since it is logged. */
export function electionNewsProblem(): string | null {
  if (!env.APIFY_TOKEN) return 'APIFY_TOKEN is not set';
  if (!env.APIFY_NEWS_ACTOR_ID) return 'APIFY_NEWS_ACTOR_ID is not set (choose the scraper with npm run test:news-actors)';
  try {
    parseInputOverrides(env.APIFY_NEWS_INPUT_JSON);
  } catch {
    return 'APIFY_NEWS_INPUT_JSON is not a valid JSON object';
  }
  if (!cron.validate(env.NEWS_2028_SYNC_CRON)) return 'NEWS_2028_SYNC_CRON is not a valid cron expression';
  return null;
}

/** An error from Apify or Anthropic can repeat the request it was about, token included. */
export function withoutSecrets(text: string): string {
  const set = [env.APIFY_TOKEN, env.ANTHROPIC_API_KEY].filter((secret): secret is string => !!secret);
  return set.reduce((rest, secret) => rest.replaceAll(secret, '[removed]'), text)
    .replace(/apify_api_\w+|sk-ant-[\w-]+|(?<=token=)[^&\s"']+|(?<=bearer )[^\s"',]+/gi, '[removed]');
}

async function readField(): Promise<FieldRead> {
  const polls = env.POLLS_ENABLED ? getPollsDb() : null;
  const { data } = await fieldAnswer(prisma, polls);
  return { people: data.candidates, pollsUnreadable: polls !== null && data.polledFrom.D === null };
}

export function electionNewsSettings(): ElectionNewsPlanOptions & { startUsd: number } {
  const actor = testedActor();
  return {
    field: readField,
    resultsPerQuery: env.NEWS_2028_RESULTS_PER_QUERY,
    // The price setting is shared with Top stories, whose actor may be cheaper.
    pricePer1000Usd: Math.max(env.APIFY_PRICE_PER_1000_USD, actor?.pricePer1000Usd ?? 0),
    startUsd: actor?.startUsd ?? 0,
    budget: { dailyUsd: env.NEWS_2028_DAILY_BUDGET_USD, totalUsd: env.NEWS_2028_MONTHLY_BUDGET_USD },
  };
}

/** The results feed's bucket, or its folder on disk when no bucket is set. */
export function electionNewsStore() {
  return artifactStoreFromSettings({
    bucket: env.RESULTS_ARTIFACT_BUCKET, endpoint: env.RESULTS_ARTIFACT_BUCKET_ENDPOINT, region: env.RESULTS_ARTIFACT_BUCKET_REGION,
    accessKeyId: env.RESULTS_ARTIFACT_BUCKET_ACCESS_KEY_ID, secretAccessKey: env.RESULTS_ARTIFACT_BUCKET_SECRET_ACCESS_KEY, prefix: 'raw/apify-news',
  }) ?? diskArtifactStore(env.RESULTS_RAW_ARTIFACT_DIR);
}

/** Run to completion. Throws SyncAlreadyRunningError if a run is already going. */
export async function runElectionNews(log: (message: string) => void = console.log): Promise<ElectionNewsSyncStats> {
  const problem = electionNewsProblem();
  if (problem) throw new Error(`2028 news is unavailable: ${problem}`);
  const token = await acquireSyncLease(NEWS_2028_LEASE, NEWS_2028_LEASE_MS);
  if (!token) throw new SyncAlreadyRunningError();
  try {
    const wait = await waitForDailyCap(prisma);
    if (wait > 0) {
      log(`📰 2028 news: waiting ${Math.ceil(wait / 1000)} s for the last run to leave the 24-hour budget`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return await syncElectionNews(prisma, {
      ...electionNewsSettings(),
      search: new ApifyNewsClient({
        token: env.APIFY_TOKEN!, actorId: env.APIFY_NEWS_ACTOR_ID!, inputOverrides: testedActor()?.input ?? parseInputOverrides(env.APIFY_NEWS_INPUT_JSON),
      }),
      store: electionNewsStore(),
      ai: env.NEWS_2028_AI_ENABLED
        ? { client: env.ANTHROPIC_API_KEY ? new AnthropicLabelClient(env.ANTHROPIC_API_KEY) : null, model: env.NEWS_2028_AI_MODEL, dailyBudgetUsd: env.NEWS_2028_AI_DAILY_BUDGET_USD }
        : null,
      log,
    });
  } finally {
    await releaseSyncLease(NEWS_2028_LEASE, token);
  }
}
