/** The public answer for news about the 2028 race: the shown articles of the past days, as stories in three lists. */
import type { NewsTopic, PrismaClient } from '@prisma/client';
import { contentWords, groupStories, type StoryCandidate } from '../../services/news/stories.js';
import type { NormalizedArticle } from '../../services/news/normalize.js';
import { envelope, type V1Envelope } from '../../utils/v1-http.js';
import type { FieldParty } from '../presidential-field/contracts.js';
import { compareByLastName, slugOf } from '../presidential-field/names.js';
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
/** For grouping only: the keys of the people a headline mentions, and numbers that stand for its outlet and its words, quicker to compare than text. */
type Groupable = Labelled & { mentions: ReadonlySet<string>; outletNumber: number; words: number };

export interface NewsWindow {
  /** Newest first. */
  stories: Array<{ section: Section; story: NewsStory }>;
  people: NewsPerson[];
  /** Articles of these days that a reader never sees. */
  leftOut: number;
  /** The last good run. `metadata` is null when it can't be read. */
  good: { completedAt: Date; metadata: RunMetadata | null } | null;
  /** How the newest run ended, when it is newer than the last good one. */
  endedBadly: 'FAILED' | 'CANCELLED' | null;
}

/* ------------------------------------------- reading ------------------------------------------- */

/** Oldest first. Only the newest label of each article counts, and `leftOut` ones are for counting, never for showing. */
const readArticles = (db: PrismaClient, since: Date, sourceKey: string) => db.$queryRaw<Array<Omit<Labelled, 'snippet' | 'queries'> & { leftOut: boolean }>>`
  SELECT article."id", article."headline", article."outlet", article."outlet_domain" AS "outletDomain", article."url", article."published_at" AS "publishedAt",
    label."relation"::text AS "relation", label."topic"::text AS "topic", label."is_opinion" AS "isOpinion", label."people", label."parties"::text[] AS "parties",
    (label."is_hidden" OR label."relation" = 'NOT_RELATED') AS "leftOut"
  FROM "election_news_articles" article
  JOIN "ingestion_runs" run ON run."id" = article."ingestion_run_id"
  JOIN "data_sources" source ON source."id" = run."source_id" AND source."key" = ${sourceKey}
  JOIN LATERAL (SELECT * FROM "election_news_labels" WHERE "article_id" = article."id" ORDER BY "id" DESC LIMIT 1) label ON TRUE
  WHERE article."cycle" = ${NEWS_CYCLE} AND article."published_at" >= ${since}::timestamptz AT TIME ZONE 'UTC'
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

/** The words of a name or headline that have a capital, as `slugOf` writes them. */
const capitalWords = (text: string) => (text.normalize('NFC').match(/(?<![\p{L}\p{N}'’])\p{Lu}[\p{L}\p{N}'’]*/gu) ?? []).map((word) => slugOf(word.replace(/['’]s$/i, '')));
const lastWord = ({ name }: NewsPerson) => capitalWords(name).filter((word) => !/^(jr|sr|ii|iii|iv)$/.test(word)).at(-1);

/**
 * Adds everyone a headline may mention. The labels name nobody when a name is unclear, but two headlines that may be
 * about different people must not become one story. A last name that a matched person has is taken to be theirs.
 */
function withMentions(articles: Labelled[], people: NewsPerson[]): Groupable[] {
  const byName = new Map<string, NewsPerson[]>();
  for (const person of people) {
    const name = lastWord(person);
    if (name) byName.set(name, [...(byName.get(name) ?? []), person]);
  }
  const numbers = new Map<string, number>();
  const numberOf = (text: string) => numbers.get(text) ?? numbers.set(text, numbers.size).size - 1;
  return articles.map((article) => {
    const matched = new Set(article.people.map(lastWord));
    const maybe = capitalWords(article.headline).flatMap((word) => (matched.has(word) ? [] : byName.get(word) ?? []));
    return { ...article, mentions: new Set([...article.people, ...maybe].map(({ key }) => key)), outletNumber: numberOf(article.outletDomain), words: numberOf([...contentWords(article.headline)].join(' ')) };
  });
}

/**
 * Whether both mention someone whom at least one of them was matched with. With nobody matched in either, they must
 * mention the same people: "Trump" in both headlines doesn't make two candidates' launches one event.
 */
function sharePerson(a: Groupable, b: Groupable): boolean {
  if (a.people.length + b.people.length === 0) return a.mentions.size === b.mentions.size && [...a.mentions].every((key) => b.mentions.has(key));
  return a.people.some(({ key }) => b.mentions.has(key)) || b.people.some(({ key }) => a.mentions.has(key));
}

/**
 * Headlines about the race differ by little more than a name, so two candidates' launches would be one story. An article
 * must share a person with the first one in the story that mentions anybody. When it or the story mentions nobody, the
 * same goes for the parties. Comparing with the first, not with all, keeps a debate between two people one story, and
 * stops an article about both from joining what is about one to what is about the other. An outlet's own articles are
 * one story only when they say the same: just one of them is listed, so a different one would be lost.
 */
function canJoin(story: readonly Groupable[], article: Groupable): boolean {
  const own = story.find(({ outletNumber }) => outletNumber === article.outletNumber);
  if (own && own.words !== article.words) return false;
  const named = article.mentions.size > 0 && story.find(({ mentions }) => mentions.size > 0);
  if (named) return sharePerson(named, article);
  const sided = article.parties.length > 0 && story.find(({ parties }) => parties.length > 0);
  return !sided || article.parties.some((party) => sided.parties.includes(party));
}

/** Everything the page can show for a number of days, before any filter. */
export async function readWindow(db: PrismaClient, days: number, now: Date, sourceKey: string): Promise<NewsWindow> {
  const [rows, runs] = await Promise.all([readArticles(db, new Date(now.getTime() - days * 24 * HOUR_MS), sourceKey), readRuns(db, sourceKey)]);
  // Grouping needs neither field, and a reader never sees them.
  const articles = rows.filter((row) => !row.leftOut).map((row): Labelled => ({ ...row, snippet: null, queries: [] }));
  // The last search has the newest names and parties, so it comes last.
  const people = byLastName([...articles.flatMap((article) => article.people), ...(runs.good?.metadata?.people ?? [])]);
  const stories = groupStories(withMentions(articles, people), { maxGapHours: STORY_GAP_HOURS, canJoin }).map(placed)
    .sort((a, b) => Date.parse(b.story.publishedAt) - Date.parse(a.story.publishedAt) || (a.story.id < b.story.id ? -1 : 1));
  return { ...runs, stories, people, leftOut: rows.length - articles.length };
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

/**
 * Where a finished answer is kept, and for how long. Anyone can make up names, so only the people in the window get a
 * place of their own. A name that isn't there matches no story, which costs next to nothing to answer, so it is not reused.
 */
export function answerPlace({ days, person, topic, about }: NewsQuery, people: NewsPerson[]): { key: string; ttlMs: number } {
  if (person && !people.some(({ key }) => key === person)) return { key: 'nobody', ttlMs: 0 };
  return { key: [days, topic ?? 'all', about ? 'about' : 'any', person ?? ''].join(':'), ttlMs: KEEP_WINDOW_MS };
}

/* ------------------------------------------- answering ------------------------------------------- */

const SECTION_STORIES: Record<Section, string> = {
  democratic: 'Democratic stories', republican: 'Republican stories', overall: 'stories about other parties or the race overall',
};

function limitationsOf({ good, endedBadly }: NewsWindow, sections: Record<Section, { total: number }>): string[] {
  const limitations: string[] = [];
  if (endedBadly) limitations.push(`The last search ${endedBadly === 'FAILED' ? 'failed' : 'was skipped'}.`);
  if (good?.metadata && good.metadata.perSearch < good.metadata.wantedPerSearch) {
    limitations.push('The last finished search was cut short to stay within its budget, so it may have missed some articles.');
  }
  if (good?.metadata?.incomplete) limitations.push('The last finished search ran out of time, so it may have missed some articles.');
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
      leftOut: window.leftOut,
    },
  };
  return envelope(data, {
    sources: [{ name: 'Google News, through Apify', url: 'https://news.google.com', asOf: lastCheckedAt, note: 'Each headline belongs to its publisher and links to the article there.' }],
    limitations: limitationsOf(window, sections),
  }, now);
}
