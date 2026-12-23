/**
 * Tests Google News actors on Apify against each other before one is chosen (docs/plans/news_feature_planning.md 4.2).
 * Every actor gets the same searches and the same limit. Rows go through the real cleaning code, so an actor passes
 * here only if the news job could use what it returns. The command is scripts/test-news-actors.ts.
 */
import { safeErrorText } from '../../utils/safe-error.js';
import type { NewsSearchClient, NewsSearchResult } from './apify-client.js';
import { itemQuery, normalizeItems, type NormalizedArticle } from './normalize.js';
import { plainQuery } from './queries.js';
import type { ElectionSearch } from './queries-2028.js';
import { groupStories } from './stories.js';

export interface ActorEntry {
  id: string;
  /** Listed price of one article with its real link, on Apify's free tier (the dearest), and of one start. */
  pricePer1000Usd: number;
  startUsd: number;
  /** Changes to the default input; see buildActorInput. */
  input: Record<string, unknown>;
}

/** Prices and fields read from Apify's public API on Dec 22, 2026. Users are over the 30 days before. */
export const ACTORS: ActorEntry[] = [
  { // 283 users
    id: 'automation-lab/google-news-scraper', pricePer1000Usd: 2.5, startUsd: 0.005,
    input: { queries: '$PLAIN_QUERIES', timeframe: null, publishedWithin: { $BY_DAYS: { 1: '1d', 2: '2d', 3: '3d', 7: '7d' } }, maxItems: null, maxItemsPerQuery: null, maxArticles: '$MAX_PER_QUERY' },
  },
  { // 579 users
    id: 'data_xplorer/google-news-scraper-fast', pricePer1000Usd: 4, startUsd: 0,
    input: { queries: null, keywords: '$PLAIN_QUERIES', timeframe: { $BY_DAYS: { 1: '1d', 7: '7d' } }, maxItems: null, maxItemsPerQuery: null, maxArticles: '$MAX_PER_QUERY', language: null, country: null, region_language: 'US:en' },
  },
  { // 54 users. Decoding a link is a separate charge, included here.
    id: 'memo23/google-news-scraper', pricePer1000Usd: 1.9, startUsd: 0.002,
    input: { queries: '$PLAIN_QUERIES', timeframe: { $BY_DAYS: { 1: 'last_day', 7: 'last_week' } }, maxItemsPerQuery: null, maxArticlesPerInput: '$MAX_PER_QUERY', decodeUrls: null, resolveUrls: true },
  },
  { // 1 user, but the cheapest that documents search operators
    id: 'nexuscortex/google-news-scraper', pricePer1000Usd: 1.5, startUsd: 0.00005,
    input: { timeframe: null, maxItemsPerQuery: null, maxItemsPerFeed: '$MAX_PER_QUERY', language: null, country: null },
  },
];

/** Room for price changes; Apify stops a run at this cost. */
const CAP_MARGIN = 1.2;
/** Share of rows that must have what the news job needs. */
export const PASS_SHARE = 0.95;
/** Fewer rows than this cannot tell a good actor from a lucky one. */
export const MIN_ROWS = 20;
const HOUR_MS = 3_600_000;
/** Google rounds "past day", so allow an hour. */
const WINDOW_SLACK_HOURS = 1;

const round = (usd: number) => Math.round(usd * 10_000) / 10_000;
export const listedCost = (actor: ActorEntry, rows: number) => round((rows * actor.pricePer1000Usd) / 1000 + actor.startUsd);
/** The most one actor's run may cost. */
export const runCap = (actor: ActorEntry, searches: number, perQuery: number) => round(listedCost(actor, searches * perQuery) * CAP_MARGIN);

export interface Check { name: string; ok: boolean; detail: string }

export interface ActorScore {
  rows: number;
  checks: Check[];
  passed: boolean;
  /** Distinct articles the news job would keep. */
  articles: NormalizedArticle[];
  stories: number;
  outlets: number;
  /** Kept articles whose headline or summary mentions the race itself. A rough guide for reading the list by hand. */
  mentionRace: number;
  /** Searches with no rows, by the kind of search. Null when the actor does not say which search found a row. */
  emptySearches: { D: number; R: number; other: number } | null;
}

const MENTIONS_RACE = /\b2028\b|\bpresidential (primary|bid|run|race|campaign|candidate|nominee|nomination|contender|hopeful|ambitions?)\b|\brun(s|ning)? for president\b|\bwhite house (bid|run|race)\b/i;

const plain = (query: string) => plainQuery(query).toLowerCase().replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/** The search a row says it came from. Some actors add a label or a time window around the words. */
export function searchFor(reported: string | null, searches: readonly ElectionSearch[]): ElectionSearch | null {
  if (!reported) return null;
  const text = plain(reported);
  return searches.find((search) => plain(search.query) === text)
    ?? searches.find((search) => text.includes(plain(search.query)))
    ?? null;
}

const percent = (part: number, whole: number) => (whole === 0 ? 'none' : `${Math.floor((part / whole) * 100)}% (${part} of ${whole})`);

export function scoreActor(items: unknown[], searches: readonly ElectionSearch[], perQuery: number, now: Date): ActorScore {
  let checked = 0;
  let usable = 0;
  let named = 0;
  let inWindow = 0;
  const perSearch = new Map<ElectionSearch, number>();
  for (const item of items) {
    // One at a time and with no age limit, so a repeat or an old article isn't counted as a missing link or time.
    const { articles, rejected } = normalizeItems([item], { now, windowHours: 100 * 365 * 24 });
    const search = item && typeof item === 'object' ? searchFor(itemQuery(item as Record<string, unknown>), searches) : null;
    if (search) {
      named += 1;
      perSearch.set(search, (perSearch.get(search) ?? 0) + 1);
    }
    if (rejected.excluded_domain) continue; // a real link we choose not to use
    checked += 1;
    if (articles.length === 0) continue;
    usable += 1;
    if (now.getTime() - articles[0].publishedAt.getTime() <= (24 + WINDOW_SLACK_HOURS) * HOUR_MS) inWindow += 1;
  }
  const over = [...perSearch.values()].filter((count) => count > perQuery).length;
  const enough = (part: number, whole: number) => whole > 0 && part / whole >= PASS_SHARE;
  const checks: Check[] = [
    { name: 'Enough rows to judge', ok: items.length >= MIN_ROWS, detail: `${items.length} (at least ${MIN_ROWS})` },
    { name: 'Real link, headline and time', ok: enough(usable, checked), detail: percent(usable, checked) },
    { name: 'From the past day', ok: enough(inWindow, usable), detail: percent(inWindow, usable) },
    { name: 'Says which search found it', ok: enough(named, items.length), detail: percent(named, items.length) },
    { name: `At most ${perQuery} per search`, ok: named > 0 && over === 0, detail: named === 0 ? 'unknown' : `${over} searches over` },
  ];
  const { articles } = normalizeItems(items, { now, windowHours: 24 + WINDOW_SLACK_HOURS });
  const empty = searches.filter((search) => !perSearch.has(search));
  const people = (party: 'D' | 'R') => empty.filter((search) => search.kind === 'person' && search.party === party).length;
  return {
    rows: items.length,
    checks,
    passed: checks.every((check) => check.ok),
    articles,
    stories: groupStories(articles).length,
    outlets: new Set(articles.map((article) => article.outletDomain)).size,
    mentionRace: articles.filter((article) => MENTIONS_RACE.test(`${article.headline} ${article.snippet ?? ''}`)).length,
    emptySearches: named === 0 ? null : { D: people('D'), R: people('R'), other: empty.length - people('D') - people('R') },
  };
}

export interface ActorOutcome {
  actor: ActorEntry;
  status: 'done' | 'failed' | 'skipped';
  reason?: string;
  seconds: number;
  /** What this run counts for against the limit: the dearer of Apify's figure and the listed price. */
  countedUsd: number;
  result: NewsSearchResult | null;
  score: ActorScore | null;
}

export interface TestOptions {
  actors: readonly ActorEntry[];
  searches: readonly ElectionSearch[];
  perQuery: number;
  /** The most all runs together may cost. */
  maxUsd: number;
  clientFor(actor: ActorEntry): NewsSearchClient;
  /** Called as soon as a run ends, so paid-for rows are saved even if a later run crashes. */
  onResult?(outcome: ActorOutcome, at: Date): Promise<void>;
  now?(): Date;
  log?(message: string): void;
}

/** One actor after another, so spending is known before the next starts. */
export async function testActors(options: TestOptions): Promise<ActorOutcome[]> {
  const { actors, searches, perQuery, maxUsd, clientFor, onResult, now = () => new Date(), log = console.log } = options;
  const outcomes: ActorOutcome[] = [];
  let spent = 0;
  for (const actor of actors) {
    const cap = runCap(actor, searches.length, perQuery);
    const base = { actor, seconds: 0, countedUsd: 0, result: null, score: null };
    if (spent + cap > maxUsd) {
      const reason = `could cost $${cap.toFixed(2)}, and only $${Math.max(0, maxUsd - spent).toFixed(2)} of the $${maxUsd.toFixed(2)} limit is left`;
      log(`⏭️  ${actor.id}: skipped, ${reason}`);
      outcomes.push({ ...base, status: 'skipped', reason });
      continue;
    }
    log(`▶️  ${actor.id}: ${searches.length} searches, at most $${cap.toFixed(2)}`);
    const started = now();
    let outcome: ActorOutcome;
    try {
      const result = await clientFor(actor).search({
        queries: searches.map((search) => search.query), maxItemsPerQuery: perQuery, maxItems: searches.length * perQuery, maxChargeUsd: cap,
      });
      const ended = now();
      outcome = {
        actor, status: 'done', seconds: Math.round((ended.getTime() - started.getTime()) / 1000), result,
        countedUsd: Math.max(result.costUsd ?? 0, listedCost(actor, result.items.length)),
        score: scoreActor(result.items, searches, perQuery, started),
      };
    } catch (error) {
      // The run may have started and been charged before it failed, so it counts in full.
      const reason = safeErrorText(error);
      outcome = { ...base, status: 'failed', reason, countedUsd: cap, seconds: Math.round((now().getTime() - started.getTime()) / 1000) };
    }
    spent += outcome.countedUsd;
    outcomes.push(outcome);
    log(outcome.status === 'done'
      ? `   ${outcome.score!.passed ? 'passed' : 'did not pass'}: ${outcome.result!.items.length} rows, ${outcome.score!.articles.length} usable articles, ${outcome.seconds}s, $${outcome.countedUsd.toFixed(3)}`
      : `   failed: ${outcome.reason}`);
    await onResult?.(outcome, started);
  }
  return outcomes;
}

/* ------------------------------------------- reports ------------------------------------------- */

/** Rows for reading by hand. A leading = + - or @ is quoted, so a headline can't run as a spreadsheet formula. */
export function reviewCsv(outcomes: readonly ActorOutcome[]): string {
  const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
  const rows = outcomes.flatMap(({ actor, score }) => (score?.articles ?? []).map((article) => [
    actor.id, article.headline, article.outlet, article.publishedAt.toISOString(), article.queries.map(plainQuery).join(' | '), article.url, '',
  ]));
  return `${[['actor', 'headline', 'outlet', 'published', 'found_by', 'link', 'about_2028_yes_maybe_no'], ...rows].map((row) => row.map(cell).join(',')).join('\n')}\n`;
}

export function reportMarkdown(outcomes: readonly ActorOutcome[], context: { searches: number; perQuery: number; template: string; at: Date }): string {
  const { searches, perQuery, template, at } = context;
  const lines = [
    '# Google News actor test', '',
    `${at.toISOString()} · ${searches} searches · ${perQuery} results each · "${template}" name searches`, '',
    '| Actor | Result | Rows | Usable articles | Stories | Outlets | Mention the race | Seconds | Apify reported | Listed price |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...outcomes.map(({ actor, status, score, result, seconds }) => (score && result
      ? `| ${actor.id} | ${score.passed ? 'Passed' : 'Did not pass'} | ${score.rows} | ${score.articles.length} | ${score.stories} | ${score.outlets} | ${score.mentionRace} | ${seconds} | ${result.costUsd === null ? 'not given' : `$${result.costUsd.toFixed(4)}`} | $${listedCost(actor, score.rows).toFixed(4)} |`
      : `| ${actor.id} | ${status === 'skipped' ? 'Skipped' : 'Failed'} | – | – | – | – | – | ${seconds} | – | – |`)),
    '', 'If the two costs differ, trust the run\'s page in the Apify console.', '',
  ];
  for (const { actor, score, reason } of outcomes) {
    lines.push(`## ${actor.id}`, '');
    if (!score) {
      lines.push(reason ?? 'No result', '');
      continue;
    }
    lines.push(...score.checks.map((check) => `- ${check.ok ? 'Pass' : '**Fail**'}: ${check.name}: ${check.detail}`));
    const empty = score.emptySearches;
    lines.push(empty
      ? `- Searches with nothing: ${empty.D} Democratic names, ${empty.R} Republican names, ${empty.other} others`
      : '- Searches with nothing: unknown', '');
  }
  return lines.join('\n');
}
