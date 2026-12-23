/**
 * Runs a Google News search actor on Apify and returns its dataset items.
 *
 * The actor is configuration, never code: APIFY_NEWS_ACTOR_ID picks it, and
 * APIFY_NEWS_INPUT_JSON adjusts the input for actors whose fields differ from
 * the default shape (see buildActorInput). Runs are asynchronous: start, wait,
 * then read the default dataset. The synchronous endpoint gives up after 300
 * seconds and loses the run.
 *
 * Every run caps its own cost with maxItems (pay per result) and
 * maxTotalChargeUsd (pay per event), so a bug here cannot spend past the budget.
 */
import { ApifyApiError, ApifyClient } from 'apify-client';
import { plainQuery } from './queries.js';

export interface NewsSearchRequest {
  queries: string[];
  maxItemsPerQuery: number;
  /** Charged results across all queries. */
  maxItems: number;
  /** Most this run may cost, in USD. */
  maxChargeUsd: number;
  /** How many days back to search, for actors with their own time filter. One when not given. */
  days?: number;
}

export interface NewsSearchResult {
  items: unknown[];
  actorId: string;
  runId: string;
  /** The actor's version that ran, when Apify reports it. */
  build?: string | null;
  status: string;
  /** What Apify billed for the run, when it reports it. */
  costUsd: number | null;
}

/** The part of a search source that the sync needs; tests pass a fake. */
export interface NewsSearchClient {
  readonly actorId: string;
  search(request: NewsSearchRequest): Promise<NewsSearchResult>;
}

export class NewsSearchError extends Error {
  constructor(message: string, readonly runId?: string) {
    super(message);
    this.name = 'NewsSearchError';
  }
}

/** Apify refused the request to start (a wrong token, an unknown actor), so nothing ran. Any other failure may have been charged. */
export const neverStarted = (error: unknown) => error instanceof ApifyApiError && error.httpMethod?.toLowerCase() === 'post' && error.statusCode >= 400 && error.statusCode < 500;

/** Placeholder in APIFY_NEWS_INPUT_JSON that becomes the query list. */
export const QUERIES_PLACEHOLDER = '$QUERIES';
/** The query list without the `when:1d` operator, for actors that take their own time filter. */
export const PLAIN_QUERIES_PLACEHOLDER = '$PLAIN_QUERIES';
/** The most results per search, for actors with their own name for it. A typed-in number would not shrink with the budget. */
export const MAX_PER_QUERY_PLACEHOLDER = '$MAX_PER_QUERY';

/** Key of an object like `{"$BY_DAYS": {"1": "last_day", "7": "last_week"}}`: actors name their time windows differently. */
export const BY_DAYS_PLACEHOLDER = '$BY_DAYS';

/** The first window that covers `days`, or the longest one. Undefined when `value` is not a $BY_DAYS object. */
function windowFor(value: unknown, days: number): unknown {
  if (typeof value !== 'object' || value === null || !(BY_DAYS_PLACEHOLDER in value)) return undefined;
  const windows = Object.entries((value as Record<string, Record<string, unknown>>)[BY_DAYS_PLACEHOLDER] ?? {})
    .map(([covers, name]) => [Number(covers), name] as const).sort(([a], [b]) => a - b);
  return (windows.find(([covers]) => covers >= days) ?? windows.at(-1))?.[1];
}

/**
 * The actor input. The default fields match the common Google News actors
 * (`queries`, `timeframe`, `maxItems`, `language`, `country`, `decodeUrls`).
 * `overrides` is merged on top: a null value removes a field, and the string
 * "$QUERIES" is replaced by the query list, so an actor that calls the field
 * `searchTerms` takes `{"queries": null, "searchTerms": "$QUERIES"}`.
 * "$PLAIN_QUERIES" is the same list without `when:1d`: some actors search the
 * operator as text and return few, old results, so they need their own time
 * filter instead (stevenkramp/google-news-scraper takes `"timeRange": "day"`).
 * "$MAX_PER_QUERY" is the limit per search, as a number, and `{"$BY_DAYS": {...}}` is the time window for `days`.
 */
export function buildActorInput(request: NewsSearchRequest, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const days = request.days ?? 1;
  const input: Record<string, unknown> = {
    queries: request.queries,
    timeframe: `${days}d`,
    maxItems: request.maxItems,
    maxItemsPerQuery: request.maxItemsPerQuery,
    language: 'en',
    country: 'US',
    decodeUrls: true,
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) delete input[key];
    else if (value === QUERIES_PLACEHOLDER) input[key] = request.queries;
    else if (value === PLAIN_QUERIES_PLACEHOLDER) input[key] = request.queries.map(plainQuery);
    else if (value === MAX_PER_QUERY_PLACEHOLDER) input[key] = request.maxItemsPerQuery;
    else input[key] = windowFor(value, days) ?? value;
  }
  return input;
}

/** Parses APIFY_NEWS_INPUT_JSON; anything but a JSON object is a configuration error. */
export function parseInputOverrides(json: string | undefined): Record<string, unknown> {
  if (!json?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    // The parser's own message quotes the setting, and this one is logged.
    throw new Error('APIFY_NEWS_INPUT_JSON is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('APIFY_NEWS_INPUT_JSON must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

export interface ApifyNewsClientOptions {
  token: string;
  actorId: string;
  /** The actor's version to run. Without it, the author's newest one runs, whatever has changed in it. */
  build?: string;
  inputOverrides?: Record<string, unknown>;
  /** How long to wait for the run before aborting it. */
  waitSecs?: number;
  /** Tests use their own server. */
  baseUrl?: string;
}

export class ApifyNewsClient implements NewsSearchClient {
  readonly actorId: string;
  private readonly client: ApifyClient;
  /**
   * Starts runs, and never asks twice: when the reply to a start is lost, the run may be going, and asking again would
   * pay for a second one that no cap counts.
   */
  private readonly starter: ApifyClient;
  private readonly build: string | undefined;
  private readonly overrides: Record<string, unknown>;
  private readonly waitSecs: number;

  constructor(options: ApifyNewsClientOptions) {
    this.actorId = options.actorId;
    const { token, baseUrl } = options;
    this.client = new ApifyClient({ token, baseUrl });
    this.starter = new ApifyClient({ token, baseUrl, maxRetries: 0 });
    this.build = options.build || undefined;
    this.overrides = options.inputOverrides ?? {};
    this.waitSecs = options.waitSecs ?? 600;
  }

  async search(request: NewsSearchRequest): Promise<NewsSearchResult> {
    const started = await this.starter.actor(this.actorId).start(buildActorInput(request, this.overrides), {
      maxItems: request.maxItems,
      maxTotalChargeUsd: request.maxChargeUsd,
      build: this.build,
    });
    const run = await this.client.run(started.id).waitForFinish({ waitSecs: this.waitSecs });
    if (run.status === 'READY' || run.status === 'RUNNING') {
      await this.client.run(run.id).abort().catch(() => {});
      throw new NewsSearchError(`Apify run ${run.id} was still running after ${this.waitSecs}s and was aborted`, run.id);
    }
    // A run that timed out keeps the items it saved, and they were paid for.
    if (run.status !== 'SUCCEEDED' && run.status !== 'TIMED-OUT') {
      throw new NewsSearchError(`Apify run ${run.id} ended ${run.status}`, run.id);
    }
    const { items } = await this.client.dataset(run.defaultDatasetId).listItems({ limit: request.maxItems, clean: true });
    return {
      items,
      actorId: this.actorId,
      runId: run.id,
      build: run.buildNumber ?? null,
      status: run.status,
      costUsd: typeof run.usageTotalUsd === 'number' ? run.usageTotalUsd : null,
    };
  }
}
