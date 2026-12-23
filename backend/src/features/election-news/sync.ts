/**
 * One daily search for news about the 2028 race (specs/021-2028-news). Work out the days to cover and who to search for,
 * fit the searches into the budget, ask Apify, keep its answer, then store and label the articles not seen before.
 *
 * Every run leaves one ingestion_runs row, whatever happens to it. The spend caps add up `metadata.costUsd`, so a run
 * holds its cap there from the start, and the real cost replaces it once Apify answers. A run that is skipped, fails or
 * finds nothing leaves the older articles as they are.
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Prisma, PrismaClient } from '@prisma/client';
import { AI_LABELS_VERSION, labelWithAi, type AiLabel, type LabelClient } from '../../agents/election-news-labels.js';
import { searchFor } from '../../services/news/actor-test.js';
import { neverStarted, NewsSearchError, type NewsSearchClient, type NewsSearchResult } from '../../services/news/apify-client.js';
import { loadSpend, planRun, type BudgetLimits } from '../../services/news/budget.js';
import { describeItemShape, describeRejected, headlineKey, normalizeItems, type NormalizedArticle } from '../../services/news/normalize.js';
import { plainQuery } from '../../services/news/queries.js';
import { buildElectionSearches, type SearchPerson } from '../../services/news/queries-2028.js';
import { safeErrorText } from '../../utils/safe-error.js';
import type { ArtifactStore } from '../election-results/artifact-store.js';
import { samePerson } from '../presidential-field/names.js';
import { NEWS_2028_SOURCE_KEY, NEWS_CYCLE, RunMetadataSchema, toDbTopic, type NewsPerson, type Relation, type RunMetadata } from './contracts.js';
import { LABEL_RULES_VERSION, labelArticle, type CodeLabel } from './label.js';

export const NEWS_2028_VERSION = 'news-2028-1';
/** Outlasts Apify's 10 minute wait, the wait below and the AI. A run still marked as running after this has died. */
export const NEWS_2028_LEASE_MS = 45 * 60 * 1000;
export const MAX_DAYS = 7;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/**
 * Kept articles may be this much older than the days searched. Runs are never exactly a day apart (the clocks change,
 * a restart delays one), and Google counts "past day" loosely, so without it the articles in the gap would be lost.
 */
const SLACK_HOURS = 2;
/** Fewer related articles than this say little about whether the AI's labels are unusual. */
const MIN_TO_JUDGE_AI = 10;
const MAX_WAIT_MS = 5 * 60 * 1000;
/** An outlet's same headline within this long is the same article at another link. Under a day, because daily live updates are new each day. */
const SAME_ARTICLE_MS = 20 * HOUR_MS;

export interface FieldRead {
  /** The public list, people who withdrew included. */
  people: SearchPerson[];
  /** A polls database is set up but could not be read, so people who are only in polls are missing. */
  pollsUnreadable: boolean;
}

export interface ElectionNewsPlanOptions {
  field: () => Promise<FieldRead>;
  resultsPerQuery: number;
  pricePer1000Usd: number;
  /** `totalUsd` is for the last 30 days. */
  budget: BudgetLimits;
}

export interface ElectionNewsSyncOptions extends ElectionNewsPlanOptions {
  search: NewsSearchClient;
  /** Where Apify's answers are kept. */
  store: ArtifactStore;
  /** What the actor charges to start, on top of its price per article. */
  startUsd?: number;
  /** Null when AI labels are off. A null client means they are on but have no key. */
  ai: { client: LabelClient | null; model: string; dailyBudgetUsd: number } | null;
  now?: Date;
  /** Tests use their own source so they never touch real rows. */
  sourceKey?: string;
  log?: (message: string) => void;
}

export interface ElectionNewsSyncStats {
  status: 'SUCCEEDED' | 'SKIPPED' | 'FAILED';
  ingestionRunId: string;
  reason?: string;
  /** Rows Apify returned, and the distinct articles left after cleaning. */
  fetched: number;
  usable: number;
  newArticles: number;
  labels: Record<Relation, number>;
  days: number;
  perSearch: number;
  costUsd: number;
  aiProblem: string | null;
}

export async function ensureElectionNewsSource(db: PrismaClient, sourceKey = NEWS_2028_SOURCE_KEY) {
  // Insert-if-absent rather than upsert, so two runs starting together cannot race on the key.
  await db.dataSource.createMany({
    skipDuplicates: true,
    data: {
      key: sourceKey,
      name: 'Google News search via Apify, 2028 race',
      type: 'OTHER',
      authority: 'Each article\'s publisher',
      homepageUrl: 'https://news.google.com',
      attributionText: 'Headlines and links from each publisher, found through Google News search.',
      coverageDescription: 'News that is, or may be, about the 2028 presidential race. Article text is never fetched.',
      expectedCadenceSeconds: 24 * 60 * 60,
      isEnabled: true,
    },
  });
  return db.dataSource.findUniqueOrThrow({ where: { key: sourceKey } });
}

/** Days to search: 7 the first time, then enough to reach back to the last complete run, 7 at most. */
export function daysToCover(lastCompleteStart: Date | null, now: Date): number {
  if (!lastCompleteStart) return MAX_DAYS;
  const hours = (now.getTime() - lastCompleteStart.getTime()) / HOUR_MS;
  return Math.min(MAX_DAYS, Math.max(1, Math.ceil((hours - SLACK_HOURS) / 24)));
}

/**
 * A daily run that starts a moment earlier than yesterday's would find yesterday's cost still inside the last 24 hours
 * and shrink to what is left. This is how long to wait for that run to leave the cap; 0 when there is nothing to wait for.
 */
export async function waitForDailyCap(db: PrismaClient, sourceKey = NEWS_2028_SOURCE_KEY, now = new Date()): Promise<number> {
  const dayAgo = now.getTime() - DAY_MS;
  const leaving = await db.ingestionRun.findFirst({
    where: { source: { key: sourceKey }, createdAt: { gte: new Date(dayAgo), lte: new Date(dayAgo + MAX_WAIT_MS) } },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  });
  return leaving ? leaving.createdAt.getTime() - dayAgo + 100 : 0;
}

/** Everything decided before any money is spent. The dry run prints it. */
export async function planElectionNews(db: PrismaClient, sourceId: string, options: ElectionNewsPlanOptions, now: Date) {
  const { field, resultsPerQuery, pricePer1000Usd, budget } = options;
  const lastGood = (where: Prisma.IngestionRunWhereInput = {}) =>
    db.ingestionRun.findFirst({ where: { sourceId, status: 'SUCCEEDED', ...where }, orderBy: { startedAt: 'desc' }, select: { startedAt: true, metadata: true } });
  const [{ people: listed, pollsUnreadable }, last, lastComplete] = await Promise.all([
    field(), lastGood(), lastGood({ metadata: { path: ['incomplete'], equals: false } }),
  ]);
  const lastRun = last && RunMetadataSchema.safeParse(last.metadata).data;

  // Without this, a polls outage would drop every name that only the polls supply, which can empty one party's side.
  let fromLastRun: SearchPerson[] = [];
  if (pollsUnreadable && lastRun) {
    const ruledOut = await db.presidentialCandidate.findMany({ where: { cycle: NEWS_CYCLE, status: { in: ['DECLINED', 'WITHDRAWN'] } }, select: { key: true, name: true } });
    const known = [...listed, ...ruledOut];
    fromLastRun = lastRun.people
      .filter((person) => !known.some(({ key, name }) => key === person.key || samePerson(name, person.name)))
      .map((person) => ({ ...person, status: 'polled' }));
  }
  const people = [...listed, ...fromLastRun];
  const days = daysToCover(lastComplete?.startedAt ?? null, now);
  const searches = buildElectionSearches(people, { days });
  const spend = await loadSpend(db, sourceId, now, 30);
  const plan = planRun({ wantedItems: searches.length * resultsPerQuery, pricePer1000Usd, limits: budget, spend, minItems: searches.length, totalName: '30-day' });
  return {
    people, searches, days, spend, plan,
    perSearch: Math.floor(plan.maxItems / searches.length),
    peopleFromLastRun: fromLastRun.length > 0,
    pollsUnreadable,
    lastLabelledBy: lastRun?.labelledBy ?? null,
  };
}

const round = (usd: number) => Math.round(usd * 10_000) / 10_000;
const newsPerson = ({ key, name, party }: SearchPerson): NewsPerson => ({ key, name, party });

function countRelations(labels: Iterable<{ relation: Relation }>): RunMetadata['labels'] {
  const counts = { ABOUT: 0, MAYBE: 0, NOT_RELATED: 0 };
  for (const { relation } of labels) counts[relation] += 1;
  return counts;
}

/** Keeps Apify's answer exactly as it came, named by its hash, before anything reads it. */
async function keepAnswer(db: PrismaClient, store: ArtifactStore, ids: { sourceId: string; ingestionRunId: string }, result: NewsSearchResult, searches: string[]) {
  const fetchedAt = new Date();
  const bytes = Buffer.from(JSON.stringify({ actorId: result.actorId, runId: result.runId, searches, fetchedAt, items: result.items }));
  const contentSha256 = createHash('sha256').update(bytes).digest('hex');
  const storageKey = await store.put(`sha256/${contentSha256}.json.gz`, gzipSync(bytes));
  return db.rawArtifact.create({
    data: { ...ids, storageKey, contentSha256, contentType: 'application/json', payloadByteSize: BigInt(bytes.byteLength), fetchedAt },
  });
}

/** The AI's labels as second rows, except on an article an admin has labelled since. Returns the ones saved. */
async function addAiLabels(
  db: PrismaClient, articles: NormalizedArticle[], codeLabels: Map<string, CodeLabel>,
  options: { ai: NonNullable<ElectionNewsSyncOptions['ai']>; now: Date; log: (message: string) => void },
): Promise<{ labels: Map<string, AiLabel>; problem: string | null }> {
  const { ai: { client, model, dailyBudgetUsd }, now, log } = options;
  const none = (problem: string) => {
    log(`  AI labels: ${problem}`);
    return { labels: new Map<string, AiLabel>(), problem };
  };
  if (!client) return none('ANTHROPIC_API_KEY is not set');
  try {
    const { labels, problem } = await labelWithAi(db, articles.map(({ id, headline, snippet }) => ({ id, headline, snippet })), { client, model, dailyBudgetUsd, now, log });
    let related = 0;
    let droppedByAi = 0;
    for (const [id, label] of labels) {
      const code = codeLabels.get(id)!;
      if (code.relation !== 'NOT_RELATED') {
        related += 1;
        if (label.relation === 'NOT_RELATED') droppedByAi += 1;
      }
      // "May be related" means naming someone on the list, which the model has not seen.
      const relation = label.relation === 'MAYBE' && code.people.length === 0 ? 'NOT_RELATED' : label.relation;
      // An article that says it is about the race is never hidden on the model's word alone: one hostile headline can sway the labels of its whole batch.
      labels.set(id, { ...label, relation: relation === 'NOT_RELATED' && code.relation === 'ABOUT' ? 'MAYBE' : relation });
    }
    if (related >= MIN_TO_JUDGE_AI && droppedByAi > related / 2) log(`⚠️  AI labels: the model called ${droppedByAi} of ${related} articles not related that the code thought were. Check them in the admin list.`);
    const saved = await db.$transaction(async (tx) => {
      const ids = articles.map(({ id }) => id).filter((id) => labels.has(id));
      // An admin's change takes the same lock, so none can land between the check and the insert.
      await tx.$queryRaw`SELECT "id" FROM "election_news_articles" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
      const byAdmin = await tx.electionNewsLabel.findMany({ where: { articleId: { in: ids }, source: 'ADMIN' }, select: { articleId: true } });
      const free = ids.filter((id) => !byAdmin.some(({ articleId }) => articleId === id));
      await tx.electionNewsLabel.createMany({
        data: free.map((articleId) => {
          const { relation, topic, isOpinion, agentRunId } = labels.get(articleId)!;
          const { people, parties } = codeLabels.get(articleId)!;
          return { articleId, relation, topic: toDbTopic(topic), isOpinion, people, parties, source: 'AI' as const, version: AI_LABELS_VERSION, agentRunId };
        }),
      });
      return free;
    });
    return { labels: new Map(saved.map((id) => [id, labels.get(id)!])), problem };
  } catch (error) {
    // The articles and the code's labels are already saved, so this never fails the run.
    return none(safeErrorText(error));
  }
}

export async function syncElectionNews(db: PrismaClient, options: ElectionNewsSyncOptions): Promise<ElectionNewsSyncStats> {
  const { search, store, resultsPerQuery, pricePer1000Usd, startUsd = 0, ai, now = new Date(), sourceKey = NEWS_2028_SOURCE_KEY, log = console.log } = options;
  const source = await ensureElectionNewsSource(db, sourceKey);
  await db.dataSource.update({ where: { id: source.id }, data: { lastCheckedAt: now } });

  const abandoned = await db.ingestionRun.updateMany({
    where: { sourceId: source.id, status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - NEWS_2028_LEASE_MS) } },
    data: { status: 'FAILED', completedAt: now, errorSummary: 'The run stopped before it finished, most likely because the server restarted. Its full cap counts as spent.' },
  });
  if (abandoned.count > 0) log(`⚠️  ${abandoned.count} earlier 2028 news run${abandoned.count === 1 ? '' : 's'} never finished, now marked as failed`);

  const { people, searches, days, spend, plan, perSearch, peopleFromLastRun, pollsUnreadable, lastLabelledBy } = await planElectionNews(db, source.id, options, now);
  if (pollsUnreadable) log(`⚠️  Polls could not be read. ${peopleFromLastRun ? 'Also searching for the people of the last good run.' : 'Searching only for the people on the list.'}`);
  const queries = searches.map(({ query }) => query);
  // The run holds its whole cap until its cost is known, so a crash at any point leaves it counted.
  const metadata: RunMetadata = {
    actorId: search.actorId, searches: queries.map(plainQuery), people: searches.flatMap(({ person }) => (person ? [newsPerson(person)] : [])), peopleFromLastRun,
    days, perSearch, wantedPerSearch: resultsPerQuery, costUsd: plan.maxChargeUsd, costEstimated: plan.ok, apifyRunId: null, incomplete: false,
    rejected: {}, newArticles: 0, labels: countRelations([]), labelledBy: 'CODE', aiProblem: null,
  };
  const run = await db.ingestionRun.create({
    data: {
      sourceId: source.id, parserVersion: NEWS_2028_VERSION, startedAt: now, createdAt: now, metadata,
      ...(plan.ok ? { status: 'RUNNING' } : { status: 'CANCELLED', completedAt: new Date(), errorSummary: plan.reason }),
    },
  });
  const stats = { ingestionRunId: run.id, fetched: 0, usable: 0, newArticles: 0, labels: metadata.labels, days, perSearch, costUsd: 0, aiProblem: null };
  if (!plan.ok) {
    log(`📰 2028 news run skipped: ${plan.reason}`);
    return { status: 'SKIPPED', reason: plan.reason, ...stats };
  }

  const fail = async (reason: string, counts: Pick<Prisma.IngestionRunUpdateInput, 'recordsFetched' | 'recordsRejected'> = {}) => {
    log(`❌ 2028 news run failed: ${reason}`);
    await db.ingestionRun.update({ where: { id: run.id }, data: { status: 'FAILED', completedAt: new Date(), errorSummary: reason.slice(0, 2000), metadata, ...counts } });
    await db.dataSource.update({ where: { id: source.id }, data: { healthStatus: 'DEGRADED' } });
    return { status: 'FAILED' as const, reason, ...stats, costUsd: metadata.costUsd };
  };

  let fresh: NormalizedArticle[];
  let usable = 0;
  const codeLabels = new Map<string, CodeLabel>();
  try {
    const maxItems = perSearch * searches.length;
    log(`📰 2028 news: ${searches.length} searches over ${days} day${days === 1 ? '' : 's'}, up to ${perSearch} results each${perSearch < resultsPerQuery ? ` (cut from ${resultsPerQuery} by the budget)` : ''}, cap $${plan.maxChargeUsd.toFixed(2)}, $${spend.last24hUsd.toFixed(2)} spent in the last 24 hours`);
    const result = await search.search({ queries, maxItemsPerQuery: perSearch, maxItems, maxChargeUsd: plan.maxChargeUsd, days });
    stats.fetched = result.items.length;
    // Apify's figure may leave out the charge per article, so the listed price counts when it is higher.
    const listedUsd = round((result.items.length * pricePer1000Usd) / 1000 + startUsd);
    metadata.costEstimated = result.costUsd === null || result.costUsd < listedUsd;
    metadata.costUsd = metadata.costEstimated ? listedUsd : result.costUsd!;
    metadata.apifyRunId = result.runId;
    metadata.actorBuild = result.build ?? null;
    metadata.incomplete = result.status === 'TIMED-OUT';
    const artifact = await keepAnswer(db, store, { sourceId: source.id, ingestionRunId: run.id }, result, queries);

    const { articles, rejected } = normalizeItems(result.items, { now, windowHours: days * 24 + SLACK_HOURS });
    usable = articles.length;
    metadata.rejected = { ...rejected };
    const rejectedCount = Object.values(metadata.rejected).reduce((total, count) => total + count, 0);
    log(`  Apify run ${result.runId} ${result.status}: ${result.items.length} of up to ${maxItems} results, ${usable} usable articles, $${metadata.costUsd.toFixed(4)}`);
    if (rejectedCount > 0) log(`  Not used: ${describeRejected(rejected)}`);

    if (usable === 0) {
      await db.rawArtifact.update({ where: { id: artifact.id }, data: { status: 'REJECTED' } });
      return await fail(result.items.length === 0
        ? 'Apify returned no results'
        : `None of Apify's ${result.items.length} results could be used (${describeRejected(rejected)}). The first one: ${describeItemShape(result.items[0])}`,
      { recordsFetched: result.items.length, recordsRejected: rejectedCount });
    }

    // Actors echo a search with their own label or quotes around it, so store the one we sent.
    const queriesOf = (article: NormalizedArticle) => [...new Set(article.queries.map((query) => plainQuery(searchFor(query, searches)?.query ?? query)))];
    const everyone = people.map(newsPerson);
    const times = articles.map(({ publishedAt }) => publishedAt.getTime());
    fresh = await db.$transaction(async (tx) => {
      // The id is the link's, so an article that comes back at another link would look new, even one an admin has hidden.
      const keyOf = ({ outletDomain, headline }: { outletDomain: string; headline: string }) => `${outletDomain}|${headlineKey(headline)}`;
      const stored = (await tx.electionNewsArticle.findMany({
        where: {
          cycle: NEWS_CYCLE, ingestionRun: { sourceId: source.id },
          publishedAt: { gte: new Date(Math.min(...times) - SAME_ARTICLE_MS), lte: new Date(Math.max(...times) + SAME_ARTICLE_MS) },
        },
        select: { outletDomain: true, headline: true, publishedAt: true },
      })).map((row) => ({ key: keyOf(row), at: row.publishedAt.getTime() }));
      const unseen = articles.filter((article) => {
        const key = keyOf(article);
        return !stored.some((row) => row.key === key && Math.abs(row.at - article.publishedAt.getTime()) <= SAME_ARTICLE_MS);
      });
      const added = await tx.electionNewsArticle.createManyAndReturn({
        skipDuplicates: true,
        select: { id: true },
        data: unseen.map((article) => ({
          id: article.id, cycle: NEWS_CYCLE, headline: article.headline, snippet: article.snippet, outlet: article.outlet, outletDomain: article.outletDomain,
          url: article.url, publishedAt: article.publishedAt, queries: queriesOf(article), ingestionRunId: run.id, rawArtifactId: artifact.id,
        })),
      });
      const addedIds = new Set(added.map(({ id }) => id));
      const inserted = unseen.filter(({ id }) => addedIds.has(id));
      for (const article of inserted) codeLabels.set(article.id, labelArticle({ headline: article.headline, snippet: article.snippet, queries: queriesOf(article) }, everyone));
      await tx.electionNewsLabel.createMany({
        data: [...codeLabels].map(([articleId, { relation, topic, isOpinion, people: named, parties }]) => ({
          articleId, relation, topic: toDbTopic(topic), isOpinion, people: named, parties, source: 'CODE' as const, version: LABEL_RULES_VERSION,
        })),
      });
      metadata.newArticles = inserted.length;
      metadata.labels = countRelations(codeLabels.values());
      // With nothing new, the page still shows articles labelled by the run before.
      if (inserted.length === 0) metadata.labelledBy = lastLabelledBy ?? 'CODE';
      else if (ai) metadata.aiProblem = 'The run stopped before the AI answered';
      await tx.rawArtifact.update({ where: { id: artifact.id }, data: { status: 'VALIDATED' } });
      await tx.ingestionRun.update({
        where: { id: run.id },
        data: { status: 'SUCCEEDED', completedAt: new Date(), recordsFetched: result.items.length, recordsAccepted: usable, recordsRejected: rejectedCount, metadata },
      });
      await tx.dataSource.update({ where: { id: source.id }, data: { healthStatus: 'CURRENT', lastSuccessfulAt: new Date() } });
      return inserted;
    }, { timeout: 60_000 });
  } catch (error) {
    if (neverStarted(error)) Object.assign(metadata, { costUsd: 0, costEstimated: false });
    if (error instanceof NewsSearchError) metadata.apifyRunId = error.runId ?? null;
    Object.assign(metadata, { newArticles: 0, labels: countRelations([]), labelledBy: 'CODE', aiProblem: null });
    return await fail(safeErrorText(error), { recordsFetched: stats.fetched });
  }

  // From here the articles are saved and the run has succeeded. The AI only adds to it.
  if (ai && fresh.length > 0) {
    const { labels, problem } = await addAiLabels(db, fresh, codeLabels, { ai, now, log });
    metadata.labels = countRelations([...codeLabels].map(([id, label]) => labels.get(id) ?? label));
    metadata.labelledBy = labels.size > 0 ? 'AI' : 'CODE';
    metadata.aiProblem = problem;
    await db.ingestionRun.update({ where: { id: run.id }, data: { metadata } });
    if (problem) log(`⚠️  ${fresh.length - labels.size} of ${fresh.length} new articles keep the code's label`);
  }
  log(`✅ ${fresh.length} new articles about the 2028 race: ${metadata.labels.ABOUT} about it, ${metadata.labels.MAYBE} may be related, ${metadata.labels.NOT_RELATED} not related`);
  return { status: 'SUCCEEDED', ...stats, usable, newArticles: fresh.length, labels: metadata.labels, costUsd: metadata.costUsd, aiProblem: metadata.aiProblem };
}
