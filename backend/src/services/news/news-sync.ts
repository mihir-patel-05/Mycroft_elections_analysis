/**
 * One news run: search Apify for the past day's national politics coverage,
 * clean and group it in memory, pick the top stories, and replace the stored
 * list (docs/plans/news-agents.md, "Scope change").
 *
 * Only the published list is written: news_stories holds at most `limit` rows
 * at any time. Articles that did not make the list are dropped when the run
 * ends. Each run also writes one ingestion_runs row (counts and cost, which the
 * budget sums) and, when the agent runs, one agent_runs row.
 *
 * A run that is over budget, fails, or finds no usable articles leaves the
 * previous list in place. The API hides stories older than 24 hours, so a list
 * that stops updating empties on its own rather than showing old news.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { pickTopStories, type PickerClient, type TopStory } from '../../agents/top-stories.js';
import { safeErrorText } from '../../utils/safe-error.js';
import { neverStarted, NewsSearchError, type NewsSearchClient } from './apify-client.js';
import { loadSpend, planRun, type BudgetLimits, type RunPlan } from './budget.js';
import { describeItemShape, describeRejected, normalizeItems } from './normalize.js';
import { buildNewsQueries, NEWS_QUERY_VERSION, plainQuery } from './queries.js';
import { groupStories } from './stories.js';

export const NEWS_SOURCE_KEY = 'apify-google-news';
/** Outlasts Apify's 10 minute wait, reading its answer, and the agent. A run still marked as running after this has died. */
export const NEWS_LEASE_MS = 45 * 60 * 1000;
export const AGENT_RUN_RETENTION_DAYS = 30;
const MAX_ALSO_COVERED = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface NewsSyncOptions {
  search: NewsSearchClient;
  picker: PickerClient | null;
  pickerModel: string;
  /** What the agent may spend in 24 hours. */
  pickerDailyBudgetUsd: number;
  limit: number;
  resultsPerQuery: number;
  pricePer1000Usd: number;
  budget: BudgetLimits;
  now?: Date;
  /** Tests use their own source so they never touch real rows. */
  sourceKey?: string;
  log?: (message: string) => void;
}

export interface NewsSyncStats {
  status: 'SUCCEEDED' | 'SKIPPED' | 'FAILED';
  ingestionRunId: string;
  reason?: string;
  fetched: number;
  accepted: number;
  rejected: number;
  candidates: number;
  stories: number;
  method: 'AI' | 'RANKED' | null;
  costUsd: number;
}

export async function ensureNewsSource(db: PrismaClient, sourceKey = NEWS_SOURCE_KEY) {
  // Insert-if-absent rather than upsert, so two runs starting together cannot race on the key.
  await db.dataSource.createMany({
    skipDuplicates: true,
    data: {
      key: sourceKey,
      name: 'Google News search via Apify',
      type: 'OTHER',
      authority: 'Each article\'s publisher',
      homepageUrl: 'https://news.google.com',
      attributionText: 'Headlines and links from each publisher, found through Google News search. Stories selected by VoteInformed.',
      coverageDescription: 'U.S. political news from the past 24 hours. Only the published top stories are stored; article text is never fetched.',
      expectedCadenceSeconds: 2 * 60 * 60,
      isEnabled: true,
    },
  });
  return db.dataSource.findUniqueOrThrow({ where: { key: sourceKey } });
}

/** The row for one picked story: the lead article, plus the other outlets that ran it. */
export function storyRow(top: TopStory, rank: number, ingestionRunId: string, agentRunId: string | null, method: 'AI' | 'RANKED'): Prisma.NewsStoryCreateManyInput {
  const lead = top.story.lead;
  const others = [...top.story.articles.slice(1), ...top.related.flatMap((story) => story.articles)]
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  const domains = new Set([lead.outletDomain]);
  const alsoCoveredBy: Array<{ outlet: string; url: string }> = [];
  for (const article of others) {
    if (domains.has(article.outletDomain)) continue;
    domains.add(article.outletDomain);
    if (alsoCoveredBy.length < MAX_ALSO_COVERED) alsoCoveredBy.push({ outlet: article.outlet, url: article.url });
  }
  return {
    rank,
    headline: lead.headline,
    snippet: lead.snippet,
    outlet: lead.outlet,
    outletDomain: lead.outletDomain,
    url: lead.url,
    publishedAt: lead.publishedAt,
    topic: top.topic,
    stateCode: top.stateCode,
    outletCount: domains.size,
    alsoCoveredBy,
    selectedBy: method,
    ingestionRunId,
    agentRunId,
  };
}

export async function syncNews(db: PrismaClient, options: NewsSyncOptions): Promise<NewsSyncStats> {
  const { search, picker, pickerModel, pickerDailyBudgetUsd, limit, resultsPerQuery, pricePer1000Usd, budget, now = new Date(), sourceKey = NEWS_SOURCE_KEY, log = console.log } = options;
  const source = await ensureNewsSource(db, sourceKey);
  await db.dataSource.update({ where: { id: source.id }, data: { lastCheckedAt: now } });

  const abandoned = await db.ingestionRun.updateMany({
    where: { sourceId: source.id, status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - NEWS_LEASE_MS) } },
    data: { status: 'FAILED', completedAt: now, errorSummary: 'The run stopped before it finished, most likely because the server restarted. Its full cap counts as spent.' },
  });
  if (abandoned.count > 0) log(`⚠️  ${abandoned.count} earlier news run${abandoned.count === 1 ? '' : 's'} never finished, now marked as failed`);

  const queries = buildNewsQueries(now);
  const spend = await loadSpend(db, source.id, now);
  const plan: RunPlan = planRun({ wantedItems: queries.length * resultsPerQuery, pricePer1000Usd, limits: budget, spend });
  const baseMetadata = {
    queryVersion: NEWS_QUERY_VERSION,
    queries: queries.map(plainQuery),
    actorId: search.actorId,
    plan: { maxItems: plan.maxItems, maxChargeUsd: plan.maxChargeUsd, estimateUsd: plan.estimateUsd },
    spendBefore: { last24hUsd: spend.last24hUsd, totalUsd: spend.totalUsd },
  };
  // The run holds its whole cap until its cost is known, so a crash at any point leaves it counted.
  const run = await db.ingestionRun.create({
    data: {
      sourceId: source.id, status: 'RUNNING', parserVersion: NEWS_QUERY_VERSION, startedAt: now,
      metadata: { ...baseMetadata, costUsd: plan.maxChargeUsd, costEstimated: true },
    },
  });
  const empty = { fetched: 0, accepted: 0, rejected: 0, candidates: 0, stories: 0, method: null, costUsd: 0 } as const;

  if (!plan.ok) {
    log(`📰 News run skipped: ${plan.reason}`);
    await db.ingestionRun.update({
      where: { id: run.id },
      data: { status: 'CANCELLED', completedAt: new Date(), errorSummary: plan.reason, metadata: { ...baseMetadata, costUsd: 0 } },
    });
    return { status: 'SKIPPED', ingestionRunId: run.id, reason: plan.reason, ...empty };
  }

  // The cap until the cost is known: a run may be going, and charged, even when the reply to its start is lost.
  let costUsd = plan.maxChargeUsd;
  try {
    log(`📰 Searching ${queries.length} queries, up to ${plan.maxItems} results (cap $${plan.maxChargeUsd.toFixed(2)})`);
    const maxItemsPerQuery = Math.max(1, Math.floor(plan.maxItems / queries.length));
    const result = await search.search({ queries, maxItemsPerQuery, maxItems: plan.maxItems, maxChargeUsd: plan.maxChargeUsd });
    // Apify's figure may leave out the charge per article, so the listed price counts when it is higher.
    const listedUsd = Math.round(result.items.length * pricePer1000Usd * 10) / 10_000;
    const costEstimated = result.costUsd === null || result.costUsd < listedUsd;
    costUsd = costEstimated ? listedUsd : result.costUsd!;

    const { articles, rejected } = normalizeItems(result.items, { now });
    const rejectedCount = Object.values(rejected).reduce((total, count) => total + (count ?? 0), 0);
    const candidates = groupStories(articles);
    log(`  Apify run ${result.runId} ${result.status}: ${result.items.length} of up to ${plan.maxItems} results, ${articles.length} usable articles, ${candidates.length} stories, $${costUsd.toFixed(4)}`);
    if (rejectedCount > 0) log(`  Rejected: ${describeRejected(rejected)}`);
    const metadata = {
      ...baseMetadata,
      apifyRunId: result.runId,
      actorBuild: result.build ?? null,
      apifyStatus: result.status,
      costUsd,
      costEstimated,
      rejected: rejected as Record<string, number>,
      articles: articles.length,
      candidates: candidates.length,
    };

    if (articles.length === 0) {
      const found = result.items.length === 0 ? 'Apify returned no results' : `rejected ${describeRejected(rejected)}`;
      const reason = `No usable articles from the past 24 hours (${found}); the previous list stays up`;
      if (result.items.length > 0) log(`  First result: ${describeItemShape(result.items[0])}`);
      await db.ingestionRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', completedAt: new Date(), recordsFetched: result.items.length, recordsRejected: rejectedCount, errorSummary: reason, metadata },
      });
      await db.dataSource.update({ where: { id: source.id }, data: { healthStatus: 'DEGRADED' } });
      return { status: 'FAILED', ingestionRunId: run.id, reason, ...empty, fetched: result.items.length, rejected: rejectedCount, costUsd };
    }

    const picked = await pickTopStories(db, candidates, { client: picker, model: pickerModel, dailyBudgetUsd: pickerDailyBudgetUsd, limit, now, log });
    const rows = picked.stories.map((top, index) => storyRow(top, index + 1, run.id, picked.agentRunId, picked.method));
    // Swap the whole list at once, so readers never see half of the old and half of the new.
    await db.$transaction([
      db.newsStory.deleteMany({ where: { ingestionRun: { sourceId: source.id } } }),
      db.newsStory.createMany({ data: rows }),
      db.ingestionRun.update({
        where: { id: run.id },
        data: {
          status: 'SUCCEEDED',
          completedAt: new Date(),
          recordsFetched: result.items.length,
          recordsAccepted: rows.length,
          recordsRejected: rejectedCount,
          metadata: {
            ...metadata,
            method: picked.method,
            fallbackReason: picked.fallbackReason ?? null,
            agentRunId: picked.agentRunId,
            reusedAgentOutput: picked.reusedOutput,
            droppedIds: picked.droppedIds,
            stories: rows.length,
          },
        },
      }),
      db.dataSource.update({ where: { id: source.id }, data: { healthStatus: 'CURRENT', lastSuccessfulAt: new Date() } }),
    ]);
    await pruneAgentRuns(db, now);
    log(`✅ ${rows.length} top stories published (${picked.method === 'AI' ? 'picked by the agent' : 'ranked by coverage'})`);
    return {
      status: 'SUCCEEDED',
      ingestionRunId: run.id,
      fetched: result.items.length,
      accepted: articles.length,
      rejected: rejectedCount,
      candidates: candidates.length,
      stories: rows.length,
      method: picked.method,
      costUsd,
    };
  } catch (error) {
    const message = safeErrorText(error);
    if (neverStarted(error)) costUsd = 0;
    await db.ingestionRun.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        errorSummary: message.slice(0, 2000),
        metadata: { ...baseMetadata, costUsd, costEstimated: true, apifyRunId: error instanceof NewsSearchError ? error.runId ?? null : null },
      },
    });
    await db.dataSource.update({ where: { id: source.id }, data: { healthStatus: 'DEGRADED' } });
    log(`❌ News run failed: ${message}`);
    return { status: 'FAILED', ingestionRunId: run.id, reason: message, ...empty, costUsd };
  }
}

/** Top-stories agent runs are only needed for tracing recent lists. */
export async function pruneAgentRuns(db: PrismaClient, now: Date = new Date()): Promise<number> {
  const result = await db.agentRun.deleteMany({
    where: { agent: 'TOP_STORIES', createdAt: { lt: new Date(now.getTime() - AGENT_RUN_RETENTION_DAYS * DAY_MS) } },
  });
  return result.count;
}
