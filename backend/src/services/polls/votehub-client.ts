/**
 * VoteHub Polling API client and parser (https://votehub.com/polls/api/).
 *
 * The API is free, needs no key, and is licensed CC BY 4.0: every page that
 * shows these polls must credit VoteHub. It is a beta with no versioning, so
 * the parser accepts the small variations its docs and adapters show (a bare
 * list or a wrapped one, numbers sent as strings, sponsors as a string or a
 * list) and skips a record it cannot read instead of guessing at it.
 *
 * In December 2026 the API moved from api.votehub.com to polling.votehub.com.
 * The new service pages its lists (`{ items, total }`, at most 500 a request,
 * newest first), has no /poll-types, and answers an unknown poll type with an
 * empty list instead of an error.
 *
 * Requests, retries included, are spaced `minIntervalMs` apart.
 */
import { createHash } from 'node:crypto';
import { providerFetch, ProviderRefusedError } from '../../utils/provider-fetch.js';
import { plainText } from '../../utils/provider-text.js';
import { stateNames } from '../kalshi/shared.js';

export const VOTEHUB_SOURCE = 'votehub';
/** Bump when the parser's output changes, so a sync rewrites every stored row. */
export const VOTEHUB_PARSER_VERSION = 'votehub-v2';
export const VOTEHUB_ATTRIBUTION = 'Polls via VoteHub, licensed CC BY 4.0';
export const VOTEHUB_LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/';
export const VOTEHUB_HOMEPAGE_URL = 'https://votehub.com/polls/';
/** The product's name only: no address, repository or person. */
export const VOTEHUB_USER_AGENT = 'Mycroft-Whitehall/1.0';
/** VoteHub's names for Senate and House polls. */
export const RACE_POLL_TYPES = ['us-senator', 'us-representative'] as const;
/** VoteHub's names for polls that have a subject and no race. They skip the race matcher and the review queue. */
export const SUBJECT_POLL_TYPES = ['approval', 'favorability', 'generic-ballot', 'presidential-primary'] as const;
export type SubjectPollType = (typeof SUBJECT_POLL_TYPES)[number];
export const PRIMARY_POLL_TYPE = 'presidential-primary' satisfies SubjectPollType;
/** The most polls VoteHub returns in one request. */
export const VOTEHUB_PAGE_SIZE = 500;
/** 30,000 polls of one type, several times what VoteHub holds, so a total that keeps growing cannot page forever. */
export const VOTEHUB_MAX_PAGES = 60;

export type PollOfficeCode = 'SENATE' | 'HOUSE';
export type PollPopulationCode = 'LV' | 'RV' | 'A' | 'V' | 'UNKNOWN';

export interface ParsedAnswer {
  choice: string;
  pct: number;
  /** A party the source gave with the answer (normalized), if any. */
  party: string | null;
}

export interface ParsedPoll {
  externalId: string;
  pollType: string;
  /** Null for a poll with a subject and no race (`SUBJECT_POLL_TYPES`). */
  office: PollOfficeCode | null;
  subject: string | null;
  pollster: string;
  sponsors: string[];
  /** YYYY-MM-DD */
  startDate: string | null;
  endDate: string;
  sampleSize: number | null;
  population: PollPopulationCode;
  isInternal: boolean;
  /** The party a sponsor works for ("DEM", "REP"), or null when VoteHub marks none. */
  partisan: string | null;
  url: string | null;
  /**
   * State and district when the record names them. The race matcher uses them only to break ties. On a poll without a
   * race, the state whose presidential primary it asks about; null when it is national.
   */
  stateHint: string | null;
  districtHint: string | null;
  answers: ParsedAnswer[];
}

/** A poll of a Senate or House race. */
export type ParsedRacePoll = ParsedPoll & { office: PollOfficeCode };

export const isRacePoll = (poll: ParsedPoll): poll is ParsedRacePoll => poll.office !== null;

export type ParseResult = { ok: true; poll: ParsedPoll } | { ok: false; reason: string };

export function isSubjectPollType(pollType: string): pollType is SubjectPollType {
  return (SUBJECT_POLL_TYPES as readonly string[]).includes(pollType);
}

/** Senate or House for a VoteHub poll type, or null for one that is neither (approval, generic ballot, governor). */
export function classifyPollType(pollType: string): PollOfficeCode | null {
  const type = pollType.toLowerCase();
  if (/governor|gubernatorial|generic|approval|favorab|president/.test(type)) return null;
  if (/senat/.test(type)) return 'SENATE';
  if (/house|representative|congress/.test(type)) return 'HOUSE';
  return null;
}

const NAME_TO_STATE = new Map(Object.entries(stateNames).map(([code, name]) => [name.toLowerCase(), code]));

function stateCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^[A-Za-z]{2}$/.test(trimmed) && stateNames[trimmed.toUpperCase()]) return trimmed.toUpperCase();
  return NAME_TO_STATE.get(trimmed.toLowerCase()) ?? null;
}

/** State and district named in a subject such as "PA-07", "pa-sen", or "Pennsylvania Senate". */
export function raceHintFromText(text: string | null): { state: string | null; district: string | null } {
  if (!text) return { state: null, district: null };
  // A hyphen is required, so prose such as "in 5 counties" is not read as IN-05.
  const code = /\b([A-Za-z]{2})-(\d{1,2}|AL|SEN)\b/i.exec(text);
  if (code && stateNames[code[1].toUpperCase()]) {
    const tail = code[2].toUpperCase();
    return { state: code[1].toUpperCase(), district: tail === 'SEN' ? null : tail === 'AL' ? '00' : tail.padStart(2, '0') };
  }
  // Longest names first, so "West Virginia" wins over "Virginia".
  const lower = text.toLowerCase();
  const named = [...NAME_TO_STATE.entries()].sort((a, b) => b[0].length - a[0].length).find(([name]) => lower.includes(name));
  return { state: named?.[1] ?? null, district: null };
}

const PLACES = new Map([...NAME_TO_STATE, ['district of columbia', 'DC'], ['washington dc', 'DC'], ['washington, d.c.', 'DC']]);

export interface PrimarySubject {
  cycle: number;
  party: 'D' | 'R';
  /** Null is national. */
  state: string | null;
}

/**
 * "2028 Democratic" or "2028 New Hampshire Democratic". Null for anything else, so a place we don't know is never
 * taken for a national poll.
 */
export function parsePrimarySubject(subject: string | null): PrimarySubject | null {
  const match = /^(\d{4})\s+(?:(.+?)\s+)?(Democratic|Republican)$/i.exec(subject ?? '');
  if (!match) return null;
  const place = match[2]?.toLowerCase().replace(/\s+/g, ' ');
  const state = place ? PLACES.get(place) ?? null : null;
  if (place && !state) return null;
  return { cycle: Number(match[1]), party: match[3].toLowerCase() === 'democratic' ? 'D' : 'R', state };
}

const PARTY_CODES: Array<[RegExp, string]> = [
  [/^(d|dem|democrat|democratic|dfl)$/i, 'DEM'],
  [/^(r|rep|republican|gop)$/i, 'REP'],
  [/^(i|ind|independent|npa|nonpartisan|no party)$/i, 'IND'],
  [/^(l|lib|libertarian)$/i, 'LIB'],
  [/^(g|grn|gre|green)$/i, 'GRN'],
];

/** "Democratic" or "D" → "DEM"; FEC codes ("DEM", "REP", "DFL", "IND") too. Unknown parties are "OTH"; blank is null. */
export function normalizeParty(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  return PARTY_CODES.find(([pattern]) => pattern.test(trimmed))?.[1] ?? 'OTH';
}

function population(value: unknown): PollPopulationCode {
  const code = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return code === 'lv' ? 'LV' : code === 'rv' ? 'RV' : code === 'a' ? 'A' : code === 'v' ? 'V' : 'UNKNOWN';
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (!match || Number.isNaN(Date.parse(`${match[1]}T00:00:00Z`))) return null;
  return match[1];
}

function number(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value.replace(/[,%\s]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function sponsors(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[;,]/) : [];
  return list.map(text).filter((name): name is string => Boolean(name));
}

function httpUrl(value: unknown): string | null {
  const candidate = text(value);
  return candidate && /^https?:\/\//i.test(candidate) ? candidate : null;
}

/** "DEM" or "REP" as VoteHub marks a sponsor. The feed has also sent the text "[null]", which marks nothing. */
function partisanOf(value: unknown): string | null {
  const party = text(value);
  return party && !/^\[?null\]?$/i.test(party) ? normalizeParty(party) : null;
}

/** A stable ID for a record without one, from the fields that identify a poll. */
function derivedId(record: Record<string, unknown>): string {
  const key = [record.pollster, record.poll_type, record.subject, record.start_date, record.end_date, record.population, record.sample_size]
    .map((value) => String(value ?? '')).join('|');
  return `h:${createHash('sha256').update(key).digest('hex').slice(0, 24)}`;
}

/** Read one VoteHub record. Answers outside 0–100 or without a name are dropped; a poll needs two answers. */
export function parseVoteHubPoll(raw: unknown, fallbackPollType?: string): ParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'not an object' };
  const record = raw as Record<string, unknown>;
  const pollType = text(record.poll_type) ?? fallbackPollType ?? null;
  if (!pollType) return { ok: false, reason: 'no poll_type' };
  const office = classifyPollType(pollType);
  if (!office && !isSubjectPollType(pollType)) return { ok: false, reason: `poll type ${pollType} is not one we store` };
  const pollster = text(record.pollster);
  if (!pollster) return { ok: false, reason: 'no pollster' };
  const endDate = isoDate(record.end_date);
  if (!endDate) return { ok: false, reason: 'no end_date' };
  const startDate = isoDate(record.start_date);

  const answers: ParsedAnswer[] = [];
  const seen = new Set<string>();
  for (const answer of Array.isArray(record.answers) ? record.answers : []) {
    const item = (answer ?? {}) as Record<string, unknown>;
    const given = text(item.choice) ?? text(item.answer) ?? text(item.name);
    // VoteHub has entered a few approval polls with the answer "Dissaprove"; `raw` keeps its spelling.
    const choice = !office && given && /^diss?app?rove$/i.test(given) ? 'Disapprove' : given;
    const pct = number(item.pct ?? item.percent ?? item.value);
    if (!choice || pct === null || pct < 0 || pct > 100) continue;
    // Answer names are unique per poll in the database; keep the first.
    if (seen.has(choice.toLowerCase())) continue;
    seen.add(choice.toLowerCase());
    answers.push({ choice, pct: Math.round(pct * 100) / 100, party: normalizeParty(item.party) });
  }
  if (answers.length < 2) return { ok: false, reason: 'fewer than two answers' };

  const sample = number(record.sample_size);
  const subject = text(record.subject);
  const primary = pollType === PRIMARY_POLL_TYPE ? parsePrimarySubject(subject) : null;
  if (!office && !subject) return { ok: false, reason: `${pollType} poll without a subject` };
  if (pollType === PRIMARY_POLL_TYPE && !primary) return { ok: false, reason: `primary subject "${subject}" names no party, or a place we don't know` };
  const fromText = office ? raceHintFromText(subject) : { state: primary?.state ?? null, district: null };
  const stateHint = (office ? stateCode(record.state) : null) ?? fromText.state;
  const districtValue = number(record.district ?? record.seat_number);
  const districtHint = office === 'HOUSE'
    ? (districtValue !== null && Number.isInteger(districtValue) && districtValue >= 0 && districtValue < 100 ? String(districtValue).padStart(2, '0') : fromText.district)
    : null;

  const partisan = partisanOf(record.partisan);
  const internal = record.internal === true || record.internal === 'true' || record.partisan === true;
  const id = record.id ?? record.poll_id;
  return {
    ok: true,
    poll: {
      externalId: id !== undefined && id !== null && String(id).trim() ? String(id).trim() : derivedId(record),
      pollType,
      office,
      subject,
      pollster,
      sponsors: sponsors(record.sponsors ?? record.sponsor),
      startDate: startDate && startDate <= endDate ? startDate : null,
      endDate,
      sampleSize: sample !== null && Number.isInteger(sample) && sample > 0 ? sample : null,
      population: population(record.population),
      // Outside races, a party committee's poll is an internal too: listed, never averaged.
      isInternal: internal || (!office && partisan !== null),
      partisan,
      url: httpUrl(record.url ?? record.source_url ?? record.source),
      stateHint,
      districtHint,
      answers,
    },
  };
}

/** One answer's value on one day of a series VoteHub averages itself. */
export interface VoteHubAveragePoint {
  /** YYYY-MM-DD */
  day: string;
  choice: string;
  pct: number;
  lower: number | null;
  upper: number | null;
}

/**
 * /averages/{key}/values: `{ "2025-01-21": { "approve": { "average": 56, "lower"?, "upper"? }, ... }, ... }`.
 * A day or an answer that can't be read is left out; a response with nothing readable is an error, not an empty series.
 */
export function parseVoteHubAverage(body: unknown): VoteHubAveragePoint[] {
  const percent = (value: unknown) => {
    const parsed = number(value);
    return parsed === null || parsed < 0 || parsed > 100 ? null : Math.round(parsed * 100) / 100;
  };
  const object = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
  const points = Object.entries(object(body)).flatMap(([key, answers]) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(key) ? isoDate(key) : null;
    if (!day) return [];
    return Object.entries(object(answers)).flatMap(([name, value]) => {
      const choice = text(name);
      const item = object(value);
      const pct = percent(item.average);
      return choice && pct !== null ? [{ day, choice, pct, lower: percent(item.lower), upper: percent(item.upper) }] : [];
    });
  });
  if (points.length === 0) throw new VoteHubRequestError('VoteHub response has no daily averages');
  return points.sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * One page of a /polls response: the list, bare or wrapped in `items`, `polls` or `data`, and
 * how many polls there are in all. Without a `total`, the page is the whole list.
 */
export function pollPage(body: unknown): { polls: unknown[]; total: number } {
  if (Array.isArray(body)) return { polls: body, total: body.length };
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const polls = record.items ?? record.polls ?? record.data;
  if (!Array.isArray(polls)) throw new VoteHubRequestError('VoteHub response has no list of polls');
  return { polls, total: number(record.total) ?? polls.length };
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface VoteHubClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  retries?: number;
  retryDelayMs?: number;
  /** The least time between the starts of two requests. Defaults to 1 second. */
  minIntervalMs?: number;
  clock?: Clock;
}

export class VoteHubClient {
  requestCount = 0;
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly minIntervalMs: number;
  private readonly clock: Clock;
  private nextRequestAt = 0;

  constructor(options: VoteHubClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.retries = options.retries ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 2000;
    this.minIntervalMs = options.minIntervalMs ?? 1000;
    this.clock = options.clock ?? realClock;
  }

  pollsUrl(pollType: string, offset = 0): string {
    const query = new URLSearchParams({ poll_type: pollType, limit: String(VOTEHUB_PAGE_SIZE) });
    if (offset > 0) query.set('offset', String(offset));
    return `${this.baseUrl}/polls?${query.toString()}`;
  }

  /**
   * Every poll of one type, as raw records (parse each with `parseVoteHubPoll`). A list that ends
   * before its own `total` is an error, so a cut-off answer is never taken for the whole list.
   */
  async getPolls(pollType: string): Promise<unknown[]> {
    const polls: unknown[] = [];
    for (let pages = 0; pages < VOTEHUB_MAX_PAGES; pages++) {
      const page = pollPage(await this.getJson(this.pollsUrl(pollType, polls.length)));
      polls.push(...page.polls);
      if (polls.length >= page.total) return polls;
      if (page.polls.length === 0) throw new VoteHubRequestError(`VoteHub returned ${polls.length} of ${page.total} ${pollType} polls`);
    }
    throw new VoteHubRequestError(`VoteHub listed more than ${VOTEHUB_MAX_PAGES} pages of ${pollType} polls; none were used`);
  }

  /** The newest polls of one type, up to one page, in a single request. */
  async getNewestPolls(pollType: string): Promise<unknown[]> {
    return pollPage(await this.getJson(this.pollsUrl(pollType))).polls;
  }

  /** Every day of one of VoteHub's own averages. The endpoint is not in VoteHub's documentation. */
  async getAverage(series: string): Promise<VoteHubAveragePoint[]> {
    return parseVoteHubAverage(await this.getJson(`${this.baseUrl}/averages/${encodeURIComponent(series)}/values`));
  }

  private async getJson(url: string): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (attempt > 0) await this.clock.sleep(this.retryDelayMs * 2 ** (attempt - 1));
      await this.pace();
      this.requestCount++;
      try {
        const response = await providerFetch(url, {
          base: this.baseUrl,
          fetchImpl: this.fetchImpl,
          signal: AbortSignal.timeout(30_000),
          headers: { Accept: 'application/json', 'User-Agent': VOTEHUB_USER_AGENT },
        });
        const body = await response.text();
        if (response.ok) {
          try {
            return JSON.parse(body);
          } catch {
            throw new VoteHubRequestError(`VoteHub returned a non-JSON response for ${url} (HTTP ${response.status})`);
          }
        }
        const message = `VoteHub API ${response.status} for ${url}: ${plainText(body, 200)}`;
        // Client errors (an unknown poll type, a moved endpoint) will not succeed on retry.
        if (response.status < 500 && response.status !== 429) throw new VoteHubRequestError(message);
        lastError = new Error(message);
      } catch (error) {
        if (error instanceof VoteHubRequestError || error instanceof ProviderRefusedError) throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /** Wait for this request's slot. The slot is reserved before waiting, so concurrent callers queue too. */
  private async pace(): Promise<void> {
    const now = this.clock.now();
    const startAt = Math.max(now, this.nextRequestAt);
    this.nextRequestAt = startAt + this.minIntervalMs;
    if (startAt > now) await this.clock.sleep(startAt - now);
  }
}

export class VoteHubRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoteHubRequestError';
  }
}
