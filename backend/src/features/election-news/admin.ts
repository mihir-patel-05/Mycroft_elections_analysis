/** The admin's side of news about the 2028 race: recent articles and searches, and corrections to the labels. */
import { Prisma, type PrismaClient } from '@prisma/client';
import { env } from '../../config/env.js';
import { loadSpend } from '../../services/news/budget.js';
import { compareByLastName } from '../presidential-field/names.js';
import { listCandidates } from '../presidential-field/service.js';
import {
  fromDbTopic, NEWS_2028_SOURCE_KEY, NEWS_CYCLE, RunMetadataSchema, toDbTopic,
  type AdminArticle, type AdminListQuery, type AdminNewsList, type AdminNewsStatus, type NewsPerson, type RelabelInput, type RunMetadata,
} from './contracts.js';
import { partiesOf } from './match.js';
import { electionNewsProblem } from './run.js';

export const ADMIN_PAGE_SIZE = 50;
export const ADMIN_LABEL_VERSION = 'admin';
const DAY_MS = 86_400_000;
const RUNS_SHOWN = 10;

export class ArticleNotFoundError extends Error {
  constructor() {
    super('This article does not exist.');
  }
}
/** The change can't be made as asked. */
export class RelabelInputError extends Error {}

const newestLabel = { labels: { orderBy: { id: 'desc' }, take: 1 } } satisfies Prisma.ElectionNewsArticleInclude;
type ArticleRow = Prisma.ElectionNewsArticleGetPayload<{ include: typeof newestLabel }>;
type Reader = PrismaClient | Prisma.TransactionClient;

const peopleOf = (label: { people: Prisma.JsonValue }) => label.people as unknown as NewsPerson[];

function view({ labels: [label], ...row }: ArticleRow): AdminArticle {
  return {
    id: row.id, headline: row.headline, snippet: row.snippet, outlet: row.outlet, url: row.url,
    publishedAt: row.publishedAt.toISOString(), searches: row.queries,
    label: {
      relation: label.relation, topic: fromDbTopic(label.topic), isOpinion: label.isOpinion, people: peopleOf(label), parties: label.parties,
      hidden: label.isHidden, source: label.source, setBy: label.createdBy, setAt: label.createdAt.toISOString(),
    },
  };
}

/* ------------------------------------------- people ------------------------------------------- */

/** One part of a run's metadata, or null: a run that failed early, or an older one, may not have it. */
function metadataPart<K extends keyof RunMetadata>(metadata: Prisma.JsonValue, key: K): RunMetadata[K] | null {
  const value = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata[key] : undefined;
  const parsed = RunMetadataSchema.shape[key].safeParse(value);
  return parsed.success ? parsed.data as RunMetadata[K] : null;
}

/** Everyone an article can be marked as being about: the presidential field's list, then who the last good search looked for. */
async function knownPeople(db: PrismaClient, sourceKey: string): Promise<NewsPerson[]> {
  const [listed, lastGood] = await Promise.all([
    listCandidates(db, NEWS_CYCLE),
    db.ingestionRun.findFirst({ where: { source: { key: sourceKey }, status: 'SUCCEEDED' }, orderBy: { completedAt: 'desc' }, select: { metadata: true } }),
  ]);
  const searched = lastGood ? metadataPart(lastGood.metadata, 'people') ?? [] : [];
  // Later entries win, so the list's own name and party are used.
  const byKey = new Map([...searched, ...listed].map(({ key, name, party }) => [key, { key, name, party }]));
  return [...byKey.values()].sort((a, b) => compareByLastName(a.name, b.name));
}

/* -------------------------------------------- list -------------------------------------------- */

/** Every article is under exactly one of about, maybe, not_related and hidden. */
const SHOW: Record<AdminListQuery['show'], Prisma.Sql> = {
  shown: Prisma.sql`NOT label."is_hidden" AND label."relation" <> 'NOT_RELATED'`,
  about: Prisma.sql`NOT label."is_hidden" AND label."relation" = 'ABOUT'`,
  maybe: Prisma.sql`NOT label."is_hidden" AND label."relation" = 'MAYBE'`,
  not_related: Prisma.sql`NOT label."is_hidden" AND label."relation" = 'NOT_RELATED'`,
  hidden: Prisma.sql`label."is_hidden"`,
  all: Prisma.sql`TRUE`,
};

export async function listArticles(db: PrismaClient, query: AdminListQuery, now = new Date(), sourceKey = NEWS_2028_SOURCE_KEY): Promise<AdminNewsList> {
  const words = (query.q ?? '').split(/\s+/).filter(Boolean);
  const matching = Prisma.sql`
    FROM "election_news_articles" article
    JOIN "ingestion_runs" run ON run."id" = article."ingestion_run_id"
    JOIN "data_sources" source ON source."id" = run."source_id" AND source."key" = ${sourceKey}
    JOIN LATERAL (
      SELECT "relation", "is_hidden" FROM "election_news_labels" WHERE "article_id" = article."id" ORDER BY "id" DESC LIMIT 1
    ) label ON TRUE
    WHERE article."cycle" = ${NEWS_CYCLE} AND article."published_at" >= ${new Date(now.getTime() - query.days * DAY_MS)}::timestamptz AT TIME ZONE 'UTC' AND ${SHOW[query.show]}
    ${Prisma.join([Prisma.empty, ...words.map((word) => Prisma.sql`AND strpos(lower(article."headline" || ' ' || article."outlet"), lower(${word}::text)) > 0`)], ' ')}`;
  const [[{ total }], ids, people] = await Promise.all([
    db.$queryRaw<Array<{ total: number }>>`SELECT COUNT(*)::int AS "total" ${matching}`,
    db.$queryRaw<Array<{ id: string }>>`
      SELECT article."id" ${matching}
      ORDER BY article."published_at" DESC, article."id" LIMIT ${ADMIN_PAGE_SIZE} OFFSET ${(query.page - 1) * ADMIN_PAGE_SIZE}`,
    knownPeople(db, sourceKey),
  ]);
  const rows = await db.electionNewsArticle.findMany({
    where: { id: { in: ids.map(({ id }) => id) } }, include: newestLabel, orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
  });
  return { articles: rows.map(view), total, page: query.page, pageSize: ADMIN_PAGE_SIZE, people };
}

/* ------------------------------------------- relabel ------------------------------------------- */

const readArticle = async (db: Reader, id: string) => {
  const row = await db.electionNewsArticle.findUnique({ where: { id }, include: newestLabel });
  if (!row) throw new ArticleNotFoundError();
  return row;
};

/** Saves the article's label with the given changes as a new label. The old ones stay. */
export async function relabelArticle(db: PrismaClient, id: string, input: RelabelInput, by: string, sourceKey = NEWS_2028_SOURCE_KEY): Promise<AdminArticle> {
  const known = input.people ? await knownPeople(db, sourceKey) : [];
  return db.$transaction(async (tx) => {
    // Without the lock, two admins could copy the same old label, and the second would undo the first.
    await tx.$queryRaw`SELECT "id" FROM "election_news_articles" WHERE "id" = ${id} FOR UPDATE`;
    const row = await readArticle(tx, id);
    const [current] = row.labels;
    const keys = [...new Set(input.people)];
    const samePeople = !input.people || (keys.length === peopleOf(current).length && peopleOf(current).every(({ key }) => keys.includes(key)));
    const next = {
      relation: input.relation ?? current.relation,
      topic: input.topic ? toDbTopic(input.topic) : current.topic,
      isHidden: input.hidden ?? current.isHidden,
    };
    if (samePeople && next.relation === current.relation && next.topic === current.topic && next.isHidden === current.isHidden) {
      throw new RelabelInputError('Nothing to change: the article already has this label.');
    }
    let people = peopleOf(current);
    let { parties } = current;
    if (!samePeople) {
      const labels = await tx.electionNewsLabel.findMany({ where: { articleId: id }, orderBy: { id: 'asc' }, select: { people: true } });
      const allowed = new Map([...labels.flatMap(peopleOf), ...known].map((person) => [person.key, person]));
      people = keys.map((key) => {
        const person = allowed.get(key);
        if (!person) throw new RelabelInputError(`"${key}" is not on the list of 2028 candidates. Add them there first.`);
        return person;
      }).sort((a, b) => compareByLastName(a.name, b.name));
      parties = partiesOf(row, people);
    }
    await tx.electionNewsLabel.create({
      data: {
        ...next, articleId: id, isOpinion: current.isOpinion, people: people as unknown as Prisma.InputJsonValue, parties,
        source: 'ADMIN', version: ADMIN_LABEL_VERSION, createdBy: by,
      },
    });
    return view(await readArticle(tx, id));
  });
}

/* -------------------------------------------- status -------------------------------------------- */

/** An error from Apify or Anthropic can repeat the request it was about, token included. */
export function withoutSecrets(text: string): string {
  const set = [env.APIFY_TOKEN, env.ANTHROPIC_API_KEY].filter((secret): secret is string => !!secret);
  return set.reduce((rest, secret) => rest.replaceAll(secret, '[removed]'), text)
    .replace(/apify_api_\w+|sk-ant-[\w-]+|(?<=token=)[^&\s"']+|(?<=bearer )[^\s"',]+/gi, '[removed]');
}

export async function newsStatus(db: PrismaClient, now = new Date(), sourceKey = NEWS_2028_SOURCE_KEY): Promise<AdminNewsStatus> {
  const source = await db.dataSource.findUnique({ where: { key: sourceKey }, select: { id: true } });
  const [spend, runs] = source ? await Promise.all([
    loadSpend(db, source.id, now, 30),
    db.ingestionRun.findMany({ where: { sourceId: source.id }, orderBy: { createdAt: 'desc' }, take: RUNS_SHOWN }),
  ]) : [{ last24hUsd: 0, totalUsd: 0 }, []];
  const problem = electionNewsProblem();
  return {
    enabled: env.NEWS_2028_ENABLED,
    problem: problem && withoutSecrets(problem),
    aiEnabled: env.NEWS_2028_AI_ENABLED,
    spend: { last24hUsd: spend.last24hUsd, last30dUsd: spend.totalUsd, dailyLimitUsd: env.NEWS_2028_DAILY_BUDGET_USD, monthlyLimitUsd: env.NEWS_2028_MONTHLY_BUDGET_USD },
    runs: runs.map((run) => {
      const aiProblem = metadataPart(run.metadata, 'aiProblem');
      const reason = run.errorSummary ?? (aiProblem && `The AI did not label this search: ${aiProblem}`);
      return {
        id: run.id, status: run.status, startedAt: run.startedAt?.toISOString() ?? null, completedAt: run.completedAt?.toISOString() ?? null,
        found: run.recordsFetched, newArticles: metadataPart(run.metadata, 'newArticles'), perSearch: metadataPart(run.metadata, 'perSearch'),
        costUsd: metadataPart(run.metadata, 'costUsd'), reason: reason && withoutSecrets(reason),
      };
    }),
  };
}
