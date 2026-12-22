/** The public answer for news about the 2028 race: the shown articles of the past days, as stories in three lists. */
import type { NewsTopic, PrismaClient } from '@prisma/client';
import { groupStories, type StoryCandidate } from '../../services/news/stories.js';
import type { NormalizedArticle } from '../../services/news/normalize.js';
import { envelope, type V1Envelope } from '../../utils/v1-http.js';
import type { FieldParty } from '../presidential-field/contracts.js';
import { compareByLastName } from '../presidential-field/names.js';
import {
  fromDbTopic, MAX_STORIES, NEWS_2028_SOURCE_KEY, NEWS_CYCLE, RunMetadataSchema,
  type News2028Data, type NewsPerson, type NewsQuery, type NewsStory, type RunMetadata,
} from './contracts.js';

const HOUR_MS = 3_600_000;
const LATE_AFTER_HOURS = 36;
/** Articles on one event further apart than this are two stories. */
const STORY_GAP_HOURS = 48;
const MAX_ALSO_COVERED = 4;
const KEEP_WINDOW_MS = 60_000;

type Section = 'democratic' | 'republican' | 'overall';
type Labelled = NormalizedArticle & { relation: 'ABOUT' | 'MAYBE'; topic: NewsTopic; isOpinion: boolean | null; people: NewsPerson[]; parties: FieldParty[] };

export interface NewsWindow {
  /** Newest first. */
  stories: Array<{ section: Section; story: NewsStory }>;
  people: NewsPerson[];
  /** The last good run. `metadata` is null when it can't be read. */
  good: { completedAt: Date; metadata: RunMetadata | null } | null;
  /** How the newest run ended, when it is newer than the last good one. */
  endedBadly: 'FAILED' | 'CANCELLED' | null;
}

/* ------------------------------------------- reading ------------------------------------------- */

/** Articles a reader may see, oldest first: only the newest label of each counts. */
const readArticles = (db: PrismaClient, since: Date, sourceKey: string) => db.$queryRaw<Array<Omit<Labelled, 'snippet' | 'queries'>>>`
  SELECT article."id", article."headline", article."outlet", article."outlet_domain" AS "outletDomain", article."url", article."published_at" AS "publishedAt",
    label."relation"::text AS "relation", label."topic"::text AS "topic", label."is_opinion" AS "isOpinion", label."people", label."parties"::text[] AS "parties"
  FROM "election_news_articles" article
  JOIN "ingestion_runs" run ON run."id" = article."ingestion_run_id"
  JOIN "data_sources" source ON source."id" = run."source_id" AND source."key" = ${sourceKey}
  JOIN LATERAL (SELECT * FROM "election_news_labels" WHERE "article_id" = article."id" ORDER BY "id" DESC LIMIT 1) label ON TRUE
  WHERE article."cycle" = ${NEWS_CYCLE} AND article."published_at" >= ${since}::timestamptz AT TIME ZONE 'UTC' AND NOT label."is_hidden" AND label."relation" <> 'NOT_RELATED'
  ORDER BY article."published_at", article."id"`;

async function readRuns(db: PrismaClient, sourceKey: string): Promise<Pick<NewsWindow, 'good' | 'endedBadly'>> {
  const source = { key: sourceKey };
  const [good, bad] = await Promise.all([
    db.ingestionRun.findFirst({
      where: { source, status: 'SUCCEEDED', completedAt: { not: null } }, orderBy: { completedAt: 'desc' },
      select: { id: true, startedAt: true, completedAt: true, metadata: true },
    }),
    db.ingestionRun.findFirst({
      where: { source, status: { in: ['FAILED', 'CANCELLED'] }, startedAt: { not: null } }, orderBy: { startedAt: 'desc' },
      select: { status: true, startedAt: true },
    }),
  ]);
  const metadata = good && RunMetadataSchema.safeParse(good.metadata);
  if (metadata?.error) console.error(`[news-2028] The details of run ${good!.id} could not be read:`, metadata.error.issues[0]);
  return {
    good: good && { completedAt: good.completedAt!, metadata: metadata?.data ?? null },
    endedBadly: bad && (!good || bad.startedAt! > good.startedAt!) ? bad.status as 'FAILED' | 'CANCELLED' : null,
  };
}

/** One entry per key, by last name. A later entry replaces an earlier one. */
const byLastName = (people: NewsPerson[]) => [...new Map(people.map((person) => [person.key, person])).values()]
  .sort((a, b) => compareByLastName(a.name, b.name) || a.key.localeCompare(b.key, 'en'));

function sectionOf(parties: ReadonlySet<FieldParty>): Section {
  if (parties.size !== 1 || parties.has('O')) return 'overall';
  return parties.has('D') ? 'democratic' : 'republican';
}

function placed({ lead, articles, outletCount }: StoryCandidate<Labelled>): NewsWindow['stories'][number] {
  const others = new Map<string, { outlet: string; url: string }>();
  for (const { outletDomain, outlet, url } of articles) {
    if (outletDomain !== lead.outletDomain && !others.has(outletDomain)) others.set(outletDomain, { outlet, url });
  }
  return {
    section: sectionOf(new Set(articles.flatMap((article) => article.parties))),
    story: {
      id: lead.id,
      headline: lead.headline,
      outlet: lead.outlet,
      url: lead.url,
      publishedAt: lead.publishedAt.toISOString(),
      relation: articles.some((article) => article.relation === 'ABOUT') ? 'about' : 'maybe',
      topic: fromDbTopic(lead.topic),
      isOpinion: lead.isOpinion,
      people: byLastName(articles.flatMap((article) => article.people)),
      alsoCoveredBy: [...others.values()].slice(0, MAX_ALSO_COVERED),
      outletCount,
    },
  };
}

/** Everything the page can show for a number of days, before any filter. */
export async function readWindow(db: PrismaClient, days: number, now: Date, sourceKey: string): Promise<NewsWindow> {
  const [rows, runs] = await Promise.all([readArticles(db, new Date(now.getTime() - days * 24 * HOUR_MS), sourceKey), readRuns(db, sourceKey)]);
  // Grouping needs neither field, and a reader never sees them.
  const articles = rows.map((row): Labelled => ({ ...row, snippet: null, queries: [] }));
  const stories = groupStories(articles, { maxGapHours: STORY_GAP_HOURS }).map(placed)
    .sort((a, b) => Date.parse(b.story.publishedAt) - Date.parse(a.story.publishedAt) || (a.story.id < b.story.id ? -1 : 1));
  // The last search has the newest names and parties, so it comes last.
  return { ...runs, stories, people: byLastName([...articles.flatMap((article) => article.people), ...(runs.good?.metadata?.people ?? [])]) };
}

const kept = new Map<string, { at: number; window: Promise<NewsWindow> }>();

/** `readWindow`, at most once a minute for each number of days, so no choice of filters can make the database work harder. */
export const keptWindow: typeof readWindow = (db, days, now, sourceKey) => {
  const key = `${sourceKey}:${days}`;
  const hit = kept.get(key);
  if (hit && now.getTime() - hit.at < KEEP_WINDOW_MS) return hit.window;
  const window = readWindow(db, days, now, sourceKey);
  kept.set(key, { at: now.getTime(), window });
  // A failed read is not kept, so the next request tries again. Whoever asked still gets the error.
  window.catch(() => {
    if (kept.get(key)?.window === window) kept.delete(key);
  });
  return window;
};

/* ------------------------------------------- answering ------------------------------------------- */

const SECTION_STORIES: Record<Section, string> = {
  democratic: 'Democratic stories', republican: 'Republican stories', overall: 'stories about both parties or the race overall',
};

function limitationsOf({ good, endedBadly }: NewsWindow, sections: Record<Section, { total: number }>): string[] {
  const limitations: string[] = [];
  if (endedBadly) limitations.push(`The last search ${endedBadly === 'FAILED' ? 'failed' : 'was skipped'}.`);
  if (good?.metadata && good.metadata.perSearch < good.metadata.wantedPerSearch) {
    limitations.push('The last finished search was cut short to stay within its budget, so it may have missed some articles.');
  }
  if (good?.metadata?.peopleFromLastRun) limitations.push('Polls could not be read for the last finished search, so it used the names from the search before it.');
  for (const [section, words] of Object.entries(SECTION_STORIES)) {
    const { total } = sections[section as Section];
    if (total > MAX_STORIES) limitations.push(`Only the newest ${MAX_STORIES} of ${total.toLocaleString('en-US')} ${words} are listed.`);
  }
  return limitations;
}

/** Filters choose among finished stories, so a story reads the same whichever filter found it. */
export async function news2028Answer(db: PrismaClient, query: NewsQuery, now = new Date(), sourceKey = NEWS_2028_SOURCE_KEY, read = readWindow): Promise<V1Envelope<News2028Data>> {
  const window = await read(db, query.days, now, sourceKey);
  const matching = window.stories.filter(({ story }) => (!query.person || story.people.some((person) => person.key === query.person))
    && (!query.topic || story.topic === query.topic) && (!query.about || story.relation === 'about'));
  const list = (section: Section) => {
    const stories = matching.flatMap((entry) => (entry.section === section ? [entry.story] : []));
    return { total: stories.length, stories: stories.slice(0, MAX_STORIES) };
  };
  const sections = { democratic: list('democratic'), republican: list('republican'), overall: list('overall') };

  const { good, endedBadly } = window;
  const lastCheckedAt = good?.completedAt.toISOString() ?? null;
  const late = endedBadly !== null || (good !== null && now.getTime() - good.completedAt.getTime() > LATE_AFTER_HOURS * HOUR_MS);
  const searched = good?.metadata?.people;
  const countOf = (party: FieldParty) => searched!.filter((person) => person.party === party).length;
  const data: News2028Data = {
    cycle: NEWS_CYCLE,
    filters: { days: query.days, person: query.person ?? null, topic: query.topic ?? null, aboutOnly: query.about !== undefined },
    people: window.people,
    ...sections,
    collection: {
      state: !good ? 'never' : late ? 'late' : 'current',
      lastCheckedAt,
      nameSearches: searched ? { D: countOf('D'), R: countOf('R'), O: countOf('O') } : null,
      perSearch: good?.metadata?.perSearch ?? null,
      labelledBy: good?.metadata ? (good.metadata.labelledBy === 'AI' ? 'ai' : 'code') : null,
    },
  };
  return envelope(data, {
    sources: [{ name: 'Google News, through Apify', url: 'https://news.google.com', asOf: lastCheckedAt, note: 'Each headline belongs to its publisher and links to the article there.' }],
    limitations: limitationsOf(window, sections),
  }, now);
}
