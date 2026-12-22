/**
 * Groups articles about the same event into stories, and ranks them without AI.
 *
 * Grouping: two headlines belong to the same story when their content words
 * overlap enough (Jaccard similarity of 0.5 or more), checked against every
 * article already in the group. The lead is the earliest article, which is
 * most often the original report; the rest become "also covered by".
 *
 * Ranking (the fallback when Agent 10 is off or fails): how many outlets ran
 * the story, decayed with a 12-hour half-life, plus a little for each search
 * that found it. Which outlet published a story is never a factor.
 */
import type { NewsTopic } from '@prisma/client';
import type { NormalizedArticle } from './normalize.js';
import { headlineKey } from './normalize.js';

export interface StoryCandidate<Article extends NormalizedArticle = NormalizedArticle> {
  /** Stable within one run: c1, c2, ... in time order. */
  id: string;
  lead: Article;
  /** Every article in the group, lead first. */
  articles: Article[];
  outletCount: number;
  latestAt: Date;
  queryHits: number;
}

const SIMILARITY = 0.5;
const HALF_LIFE_HOURS = 12;
const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'has', 'have', 'he', 'her', 'his', 'how', 'in',
  'is', 'it', 'its', 'new', 'of', 'on', 'or', 'over', 'says', 'she', 'that', 'the', 'their', 'they', 'this', 'to', 'up',
  'was', 'what', 'when', 'who', 'why', 'will', 'with', 'after', 'about', 'into', 'than', 'out', 'not', 'just', 'more',
]);

export function contentWords(headline: string): Set<string> {
  return new Set(headlineKey(headline).split(' ').filter((word) => word.length > 2 && !STOPWORDS.has(word)));
}

/**
 * `maxGapHours` is for lists that span weeks: a headline then only joins a story through an article at most that much
 * older, so "New poll of the race" in March and in April are two stories. `canJoin` can refuse an article that reads like
 * a story, given the story's articles so far, oldest first; the article then goes to its next best match. It is asked once
 * for each story and article.
 */
export function groupStories<Article extends NormalizedArticle>(
  articles: Article[],
  { maxGapHours = Infinity, canJoin = () => true }: { maxGapHours?: number; canJoin?: (story: readonly Article[], article: Article) => boolean } = {},
): Array<StoryCandidate<Article>> {
  const ordered = [...articles].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime() || a.url.localeCompare(b.url));
  const groups: Article[][] = [];
  // How many words each earlier article shares with this one, counted from the word's side, so a month of headlines
  // isn't compared pair by pair.
  const withWord = new Map<string, number[]>();
  const shared = new Uint16Array(ordered.length);
  const sizes = new Uint16Array(ordered.length);
  const groupOf = new Uint32Array(ordered.length);
  /** By story, the last article that `canJoin` refused. */
  const refused = new Uint32Array(ordered.length);
  let firstInGap = 0;
  for (const [index, article] of ordered.entries()) {
    const words = contentWords(article.headline);
    const oldest = article.publishedAt.getTime() - maxGapHours * 3_600_000;
    while (ordered[firstInGap].publishedAt.getTime() < oldest) firstInGap += 1;
    for (const word of words) {
      const list = withWord.get(word) ?? [];
      for (let i = list.length - 1; i >= 0 && list[i] >= firstInGap; i -= 1) shared[list[i]] += 1;
      list.push(index);
      withWord.set(word, list);
    }
    let best = groups.length;
    let bestScore = 0;
    for (let other = firstInGap; other < index; other += 1) {
      const score = shared[other] / (words.size + sizes[other] - shared[other]);
      // A headline of only stopwords is like no other.
      if (!(score >= SIMILARITY) || score < bestScore) continue;
      const group = groupOf[other];
      // A tie goes to the older story.
      if ((score === bestScore && group >= best) || refused[group] === index) continue;
      if (group !== best && !canJoin(groups[group], article)) {
        refused[group] = index;
        continue;
      }
      best = group;
      bestScore = score;
    }
    shared.fill(0, firstInGap, index);
    if (best === groups.length) groups.push([]);
    groups[best].push(article);
    sizes[index] = words.size;
    groupOf[index] = best;
  }
  return groups.map((group, index) => ({
    id: `c${index + 1}`,
    lead: group[0],
    articles: group,
    outletCount: new Set(group.map((article) => article.outletDomain)).size,
    latestAt: group.at(-1)!.publishedAt,
    queryHits: new Set(group.flatMap((article) => article.queries)).size,
  }));
}

export function storyScore(story: StoryCandidate, now: Date): number {
  const ageHours = Math.max(0, (now.getTime() - story.latestAt.getTime()) / 3_600_000);
  return (1 + Math.log2(story.outletCount)) * 0.5 ** (ageHours / HALF_LIFE_HOURS) + 0.1 * story.queryHits;
}

/** Highest score first; ties go to the newer story, then the headline, so the order is stable. */
export function rankStories(stories: StoryCandidate[], now: Date): StoryCandidate[] {
  const scored = stories.map((story) => ({ story, score: storyScore(story, now) }));
  scored.sort((a, b) => b.score - a.score
    || b.story.latestAt.getTime() - a.story.latestAt.getTime()
    || a.story.lead.headline.localeCompare(b.story.lead.headline));
  return scored.map((entry) => entry.story);
}

// Generic political vocabulary for the fallback, so a sports "race" or a
// "house" listing does not make the list. No party, person, or outlet names.
const POLITICS = /\b(elections?|electoral|midterms?|senate|senators?|house|congress(ional)?|congressman|congresswoman|lawmakers?|legislat\w*|campaign\w*|candidates?|ballots?|voters?|voting|votes?|polls?|polling|governors?|gubernatorial|president\w*|white house|administration|cabinet|supreme court|justices?|federal judge|democrat\w*|republican\w*|gop|bipartisan|partisan|filibuster|speaker|impeach\w*|primary|caucus|redistricting|gerrymander\w*|super pac|fundrais\w*|endorse\w*|debates?)\b/i;

export function looksPolitical(story: StoryCandidate): boolean {
  return story.articles.some((article) => POLITICS.test(`${article.headline} ${article.snippet ?? ''}`));
}

// The verb in "rules out a run" and the noun in "debate rules" are not a court's.
const COURTS = /\b(court|judge|justices?|(ruling|(?<!\b(debate|primary|party|convention|dnc|rnc) )rules)(?! (\w+self )?out\b)|lawsuit|sued|indict\w*|charged|investigation|probe|ethics)\b/i;

const TOPIC_RULES: Array<[NewsTopic, RegExp]> = [
  ['RESULTS', /\b(concedes?|projected winner|race (is )?called|election results|recount|runoff)\b/i],
  ['POLLS', /\b(polls?|polling|survey|leads? by|points? ahead)\b/i],
  ['COURTS', COURTS],
  ['VOTING', /\b(early voting|mail[- ]in|absentee|voter (id|rolls?|registration)|polling places?|ballot (access|counting)|turnout)\b/i],
  ['MONEY', /\b(fundrais\w*|raised|donors?|super pac|spending|ad buy|millions?)\b/i],
  ['CAMPAIGN', /\b(campaign\w*|debates?|rall(y|ies)|endorse\w*|ads?|candidates?|race)\b/i],
  ['WHITE_HOUSE', /\b(white house|president\w*|administration|executive order|cabinet)\b/i],
  ['CONGRESS', /\b(congress|senate|house|lawmakers?|bill|shutdown|speaker|filibuster)\b/i],
  ['POLICY', /\b(tax\w*|tariffs?|immigration|health care|economy|inflation|abortion|budget)\b/i],
];

/** A topic for code-ranked stories, from the lead headline. The agent picks its own. */
export function guessTopic(headline: string): NewsTopic {
  return TOPIC_RULES.find(([, pattern]) => pattern.test(headline))?.[0] ?? 'OTHER';
}
