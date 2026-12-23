/** News about the 2028 presidential race (specs/021-2028-news): what the job stores, and what the routes accept and answer. */
import type { NewsTopic } from '@prisma/client';
import { z } from 'zod';
import { FIELD_CYCLE, PartySchema } from '../presidential-field/contracts.js';

export const NEWS_CYCLE = FIELD_CYCLE;
/** The job's `DataSource`. Its ingestion runs hold what each search cost and found. */
export const NEWS_2028_SOURCE_KEY = 'apify-google-news-2028';

/** Someone on the presidential field's list, as they were when the article was labelled. */
export const NewsPersonSchema = z.object({ key: z.string().min(1), name: z.string().min(1), party: PartySchema }).strict();
export type NewsPerson = z.infer<typeof NewsPersonSchema>;

export const TOPICS = ['campaign', 'polls', 'congress', 'white_house', 'courts', 'money', 'voting', 'results', 'policy', 'other'] as const;
export const TopicSchema = z.enum(TOPICS);
export type NewsTopicKey = z.infer<typeof TopicSchema>;
/** The database's names are the same words in capitals. */
export const toDbTopic = (topic: NewsTopicKey) => topic.toUpperCase() as NewsTopic;
export const fromDbTopic = (topic: NewsTopic) => topic.toLowerCase() as NewsTopicKey;

/* ------------------------------------------- the job ------------------------------------------- */

/** Kept in each run's `ingestion_runs.metadata`. The page and the admin list read it. */
export const RunMetadataSchema = z.object({
  actorId: z.string(),
  /** Without their time window. */
  searches: z.array(z.string()),
  /** Who was searched for by name. */
  people: z.array(NewsPersonSchema),
  /** True when polls could not be read, so `people` was completed from the run before. */
  peopleFromLastRun: z.boolean(),
  days: z.number().int(),
  /** Asked of every search. `wantedPerSearch` is the setting; a smaller number means the budget cut it. */
  perSearch: z.number().int(),
  wantedPerSearch: z.number().int(),
  /** Read by the spend caps. What Apify billed, or the listed price when that is higher or Apify gave none. */
  costUsd: z.number(),
  costEstimated: z.boolean(),
  apifyRunId: z.string().nullable(),
  /** The actor's version that ran. Older runs have none. */
  actorBuild: z.string().nullish(),
  /** True when Apify ran out of time, so some searches may not have run. The next run searches these days again. */
  incomplete: z.boolean(),
  /** Why rows were not used, by reason (normalize.ts). */
  rejected: z.record(z.string(), z.number()),
  /** Articles not seen before. */
  newArticles: z.number().int(),
  /** The new articles' labels, whoever set them. */
  labels: z.object({ ABOUT: z.number().int(), MAYBE: z.number().int(), NOT_RELATED: z.number().int() }).strict(),
  labelledBy: z.enum(['CODE', 'AI']),
  /** Why the AI did not label this run, when it is on. */
  aiProblem: z.string().nullable(),
}).strict();
export type RunMetadata = z.infer<typeof RunMetadataSchema>;

/* ------------------------------------ GET /api/v1/news/2028 ------------------------------------ */

export const DAY_CHOICES = [1, 7, 30] as const;
/** More than this in one section are counted, not sent. */
export const MAX_STORIES = 200;

export const newsQuery = z.object({
  days: z.enum(['1', '7', '30'], { error: 'days must be 1, 7 or 30' }).default('7').transform(Number),
  person: z.string().max(100).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'person must be a key from /api/v1/field/2028, such as jane-doe').optional(),
  topic: z.enum(TOPICS, { error: `topic must be one of ${TOPICS.join(', ')}` }).optional(),
  about: z.literal('2028', { error: 'about can only be 2028' }).optional(),
});
export type NewsQuery = z.infer<typeof newsQuery>;

export const NewsStorySchema = z.object({
  /** The lead article's id. */
  id: z.string(),
  headline: z.string().min(1),
  outlet: z.string().min(1),
  url: z.string().url(),
  publishedAt: z.string().datetime(),
  /**
   * "about": about the presidential race. "maybe": names someone on the list, without mentioning the race, or the code's
   * rules say it is about the race and the AI says it is not.
   */
  relation: z.enum(['about', 'maybe']),
  topic: TopicSchema,
  /** Null when nobody has judged it. */
  isOpinion: z.boolean().nullable(),
  people: z.array(NewsPersonSchema),
  /** Other outlets that ran the story, at most 4. */
  alsoCoveredBy: z.array(z.object({ outlet: z.string(), url: z.string().url() }).strict()),
  /** Every outlet that ran it, this one included. */
  outletCount: z.number().int().positive(),
}).strict();
export type NewsStory = z.infer<typeof NewsStorySchema>;

const SectionSchema = z.object({
  /** Every story that matches, including any past MAX_STORIES. */
  total: z.number().int(),
  /** Newest first. */
  stories: z.array(NewsStorySchema).max(MAX_STORIES),
}).strict();

export const News2028DataSchema = z.object({
  cycle: z.literal(NEWS_CYCLE),
  filters: z.object({ days: z.number().int(), person: z.string().nullable(), topic: TopicSchema.nullable(), aboutOnly: z.boolean() }).strict(),
  /** Everyone the page can filter by: people searched for in the last good run, and people in the articles of this window. By last name. */
  people: z.array(NewsPersonSchema),
  /** Only about this party. */
  democratic: SectionSchema,
  republican: SectionSchema,
  /** About both parties, another party, or the race as a whole. */
  overall: SectionSchema,
  collection: z.object({
    /**
     * "pending": no search has finished, and none can start until the server has its Apify settings. "never": none has
     * finished yet. "late": the last good one is over 36 hours old, or a newer one failed.
     */
    state: z.enum(['pending', 'never', 'current', 'late']),
    /** When the last good search finished. */
    lastCheckedAt: z.string().datetime().nullable(),
    /** Name searches per party in the last good run. */
    nameSearches: z.object({ D: z.number().int(), R: z.number().int(), O: z.number().int() }).strict().nullable(),
    perSearch: z.number().int().nullable(),
    labelledBy: z.enum(['code', 'ai']).nullable(),
    /** Articles from these days that are not listed, because they are not about the race or an admin hid them. */
    leftOut: z.number().int().nonnegative(),
  }).strict(),
}).strict();
export type News2028Data = z.infer<typeof News2028DataSchema>;

/* ----------------------------------- /api/admin/election-news ----------------------------------- */

export const RELATIONS = ['ABOUT', 'MAYBE', 'NOT_RELATED'] as const;
export const RelationSchema = z.enum(RELATIONS);
export type Relation = z.infer<typeof RelationSchema>;

export const adminListQuery = z.object({
  /** "shown" is what readers can see: about and maybe, not hidden. */
  show: z.enum(['shown', 'about', 'maybe', 'not_related', 'hidden', 'all']).default('shown'),
  days: z.enum(['1', '7', '30']).default('7').transform(Number),
  /** Words in the headline or outlet. */
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type AdminListQuery = z.infer<typeof adminListQuery>;

/** Only what changes. The rest is copied from the label in use, and the result is saved as a new label. */
export const relabelBody = z.object({
  relation: RelationSchema.optional(),
  topic: TopicSchema.optional(),
  hidden: z.boolean().optional(),
  /** Keys from the presidential field, or already on the article. The parties follow from them. */
  people: z.array(z.string().max(100)).max(20).optional(),
}).strict().refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change');
export type RelabelInput = z.infer<typeof relabelBody>;

export interface AdminArticle {
  id: string;
  headline: string;
  snippet: string | null;
  outlet: string;
  url: string;
  publishedAt: string;
  searches: string[];
  label: {
    relation: Relation;
    topic: NewsTopicKey;
    isOpinion: boolean | null;
    people: NewsPerson[];
    parties: Array<'D' | 'R' | 'O'>;
    hidden: boolean;
    source: 'CODE' | 'AI' | 'ADMIN';
    setBy: string | null;
    setAt: string;
  };
}

export interface AdminNewsList {
  articles: AdminArticle[];
  total: number;
  page: number;
  pageSize: number;
  /** People an article can be marked as being about. By last name. */
  people: NewsPerson[];
}

export interface AdminNewsStatus {
  enabled: boolean;
  /** Why a search cannot run with the current settings, or null. */
  problem: string | null;
  aiEnabled: boolean;
  spend: { last24hUsd: number; last30dUsd: number; dailyLimitUsd: number; monthlyLimitUsd: number };
  /** The newest 10. */
  runs: Array<{
    id: string;
    status: string;
    startedAt: string | null;
    completedAt: string | null;
    found: number;
    newArticles: number | null;
    perSearch: number | null;
    costUsd: number | null;
    reason: string | null;
  }>;
}
