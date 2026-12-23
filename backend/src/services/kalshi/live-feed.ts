/**
 * One authenticated Kalshi WebSocket for the whole process. It subscribes to the
 * `ticker` channel for every market in the catalog, keeps the latest price per
 * market in memory, emits coalesced changes for the SSE route to fan out, and
 * queues every price change for market_ticks (F-20).
 */
import { EventEmitter } from 'node:events';
import type { KeyObject } from 'node:crypto';
import WebSocket from 'ws';
import { env } from '../../config/env.js';
import { safeErrorText } from '../../utils/safe-error.js';
import { authHeaders, loadPrivateKey } from './auth.js';
import { assignParties, buildCatalog, tickersTried, type CatalogMarket, type RaceCandidateName } from './catalog.js';
import { loadRaceCandidates } from './race-candidates.js';
import { isStateCode, quotePrice, type PriceType } from './shared.js';
import { providerFetch, ProviderRefusedError } from '../../utils/provider-fetch.js';
import { plainText } from '../../utils/provider-text.js';
import { ballotRaces } from '../../utils/races.js';
import { hourStart, writeMarketSnapshots, type SnapshotWriter } from './snapshots.js';
import { marketTickWriter, TickBuffer, tickRow, tickTime, type TickerFields } from './ticks.js';

export type FeedStatus = 'disabled' | 'connecting' | 'live' | 'degraded';

export interface PriceDelta {
  ticker: string;
  pricePercent: number | null;
  priceType: PriceType | null;
  updatedAt: string;
}
export type BoardMarket = Omit<CatalogMarket, 'seed'> & Omit<PriceDelta, 'ticker'>;
export interface BoardSnapshot {
  status: FeedStatus;
  updatedAt: string;
  markets: BoardMarket[];
}

type TickerMessage = TickerFields;
interface RawPrice { bid?: string; ask?: string; last?: string; delta: PriceDelta }

const SUBSCRIBE_CHUNK = 200;
const CATALOG_REFRESH_MS = 30 * 60_000;
const CATALOG_RETRY_MS = 5 * 60_000;
const HEARTBEAT_MS = 30_000;
const BROADCAST_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
// Checked often so an hour is still captured soon after a restart or reconnect.
const SNAPSHOT_CHECK_MS = 5 * 60_000;
// market_ticks is written this often, or sooner when a batch fills.
const TICK_FLUSH_MS = 2_000;

// Kalshi's messages are a few KB at most. The library's own limit is 100 MB.
const MAX_MESSAGE_BYTES = 1024 * 1024;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait before retrying a 429: Kalshi's Retry-After when it sends one, else 2, 4, 8, 16 seconds. */
export function rateLimitDelay(retryAfter: string | null, attempt: number): number {
  const seconds = Number(retryAfter);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 60) * 1000 : 2000 * 2 ** attempt;
}

/**
 * Spaces request starts at least `spacingMs` apart across every caller, and `pause` holds
 * all of them back after a 429. The catalog's three workers otherwise fire as fast as Kalshi
 * answers, well past its per-second read limit.
 */
export class RequestPacer {
  private nextSlot = 0;

  constructor(private readonly spacingMs: number) {}

  async wait(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.spacingMs;
    if (slot > now) await sleep(slot - now);
  }

  pause(ms: number): void {
    this.nextSlot = Math.max(this.nextSlot, Date.now() + ms);
  }
}

// About 100 lookups a refresh at 5 a second is 20 seconds, every 30 minutes. Kalshi allows 20
// reads a second, and the production and testing backends both refresh.
const restPacer = new RequestPacer(200);

/** Kalshi REST GET with pacing and retries; null on 404. Shared with the settlement job (#136). */
export async function getJson<T>(url: string): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    let delay = 500 * 2 ** attempt;
    try {
      await restPacer.wait();
      const response = await providerFetch(url, { base: env.KALSHI_REST_URL, signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
      if (response.status === 404) return null;
      if (response.ok) return response.json() as Promise<T>;
      if ((response.status !== 429 && response.status < 500) || attempt >= 4) throw new Error(`Kalshi REST returned ${response.status}`);
      if (response.status === 429) {
        delay = rateLimitDelay(response.headers.get('retry-after'), attempt);
        restPacer.pause(delay);
      }
    } catch (error) {
      if (attempt >= 4 || error instanceof ProviderRefusedError || (error instanceof Error && /returned 4\d\d/.test(error.message))) throw error;
    }
    await sleep(delay);
  }
}

/** An event the catalog could not use, as one log line. The note quotes a setting (KALSHI_TRACKED_EVENTS) and Kalshi's own titles. */
export const catalogNoteLine = (note: string) => `📈 Kalshi: ${plainText(safeErrorText(note))}; skipped`;

export class KalshiLiveFeed extends EventEmitter {
  status: FeedStatus = 'disabled';
  private catalog = new Map<string, CatalogMarket>();
  private prices = new Map<string, RawPrice>();
  private subscribed = new Set<string>();
  private pending = new Map<string, PriceDelta>();
  private socket: WebSocket | null = null;
  private keyId = '';
  private key: KeyObject | null = null;
  private nextCommandId = 1;
  private attempt = 0;
  private lastSeenAt = 0;
  private badMessageLoggedAt = 0;
  /** A handshake that nobody answers fails after this long and is tried again; the heartbeat only watches open sockets. */
  private readonly handshakeTimeoutMs: number = 15_000;
  private stopped = true;
  private timers = new Set<NodeJS.Timeout>();
  private capturedHour = 0;

  private catalogNotes = new Set<string>();
  private missingSeats = '';

  constructor(
    private readonly writeSnapshots: SnapshotWriter | null = writeMarketSnapshots,
    private readonly raceCandidates: () => Promise<Map<string, RaceCandidateName[]>> = loadRaceCandidates,
    /** Where price changes go; null when KALSHI_TICKS_ENABLED is off. */
    private readonly ticks: TickBuffer | null = env.KALSHI_TICKS_ENABLED ? new TickBuffer(marketTickWriter()) : null,
  ) {
    super();
    // Every SSE client adds listeners.
    this.setMaxListeners(0);
  }

  async start(): Promise<void> {
    if (!env.KALSHI_LIVE_ENABLED) return;
    if (!env.KALSHI_API_KEY_ID || !(env.KALSHI_PRIVATE_KEY || env.KALSHI_PRIVATE_KEY_PATH)) {
      console.warn('⚠️  KALSHI_LIVE_ENABLED is true but KALSHI_API_KEY_ID or the private key is missing; live feed disabled.');
      return;
    }
    try {
      this.key = loadPrivateKey(env.KALSHI_PRIVATE_KEY, env.KALSHI_PRIVATE_KEY_PATH);
    } catch (error) {
      console.error('❌ Could not read the Kalshi private key; live feed disabled:', safeErrorText(error));
      return;
    }
    this.keyId = env.KALSHI_API_KEY_ID;
    this.stopped = false;
    this.setStatus('connecting');
    this.every(BROADCAST_MS, () => this.flush());
    this.every(HEARTBEAT_MS, () => this.heartbeat());
    if (env.KALSHI_SNAPSHOTS_ENABLED) this.every(SNAPSHOT_CHECK_MS, () => void this.captureHour());
    if (this.ticks) this.every(TICK_FLUSH_MS, () => void this.ticks?.flush());
    await this.refreshCatalog();
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.socket?.close();
    this.socket = null;
    this.setStatus('disabled');
  }

  /** Writes the ticks still queued; for shutdown, after stop(). Never throws. */
  async flushTicks(): Promise<number> {
    return this.ticks ? this.ticks.flush() : 0;
  }

  snapshot(): BoardSnapshot {
    const markets = [...this.catalog.values()].map(({ seed: _seed, ...market }) => {
      const { ticker: _ticker, ...price } = this.prices.get(market.ticker)?.delta
        ?? { ticker: market.ticker, pricePercent: null, priceType: null, updatedAt: new Date(0).toISOString() };
      return { ...market, ...price };
    });
    return { status: this.status, updatedAt: new Date(this.lastSeenAt || Date.now()).toISOString(), markets };
  }

  /** Quotes for one Kalshi event while the socket is live; null means "ask REST instead". */
  eventQuotes(eventTicker: string): Array<BoardMarket & { pricePercent: number; priceType: PriceType }> | null {
    if (this.status !== 'live') return null;
    const markets = this.snapshot().markets.filter((market) => market.eventTicker === eventTicker);
    if (markets.length === 0) return null;
    return markets.filter((market): market is BoardMarket & { pricePercent: number; priceType: PriceType } =>
      market.pricePercent !== null && market.priceType !== null);
  }

  /** Applies one ticker update; exported for tests. Returns the change, if the shown price moved. */
  applyTicker(message: TickerMessage, now = Date.now()): PriceDelta | null {
    const ticker = message.market_ticker;
    const market = typeof ticker === 'string' ? this.catalog.get(ticker) : undefined;
    if (!ticker || !market) return null;
    // Queued only: the socket never waits on the database.
    this.ticks?.push(tickRow(message, market.eventTicker, new Date(now)));
    const previous = this.prices.get(ticker);
    const raw = {
      bid: message.yes_bid_dollars ?? previous?.bid,
      ask: message.yes_ask_dollars ?? previous?.ask,
      last: message.price_dollars ?? previous?.last,
    };
    const quote = quotePrice(raw.bid, raw.ask, raw.last);
    const delta: PriceDelta = {
      ticker,
      pricePercent: quote?.pricePercent ?? null,
      priceType: quote?.priceType ?? null,
      updatedAt: tickTime(message, new Date(now)).toISOString(),
    };
    this.prices.set(ticker, { ...raw, delta });
    if (previous && previous.delta.pricePercent === delta.pricePercent && previous.delta.priceType === delta.priceType) return null;
    this.pending.set(ticker, delta);
    return delta;
  }

  /** Replaces the catalog and seeds prices for markets the socket has not priced yet; exported for tests. */
  setCatalog(markets: CatalogMarket[], now = Date.now()): string[] {
    const added = markets.filter((market) => !this.catalog.has(market.ticker)).map((market) => market.ticker);
    this.catalog = new Map(markets.map((market) => [market.ticker, market]));
    for (const ticker of this.prices.keys()) if (!this.catalog.has(ticker)) this.prices.delete(ticker);
    for (const market of markets) {
      if (this.prices.has(market.ticker)) continue;
      const quote = quotePrice(market.seed.bid, market.seed.ask, market.seed.last);
      this.prices.set(market.ticker, { ...market.seed, delta: {
        ticker: market.ticker, pricePercent: quote?.pricePercent ?? null, priceType: quote?.priceType ?? null,
        updatedAt: new Date(now).toISOString(),
      } });
    }
    return added;
  }

  /**
   * Every catalog market with the raw prices the feed holds for it (dollar strings, as Kalshi sent them) and when they
   * last changed. For the hourly snapshot and the daily archive; check `status` first, since a board that isn't live is stale.
   */
  priceInputs(): Array<{ market: Omit<CatalogMarket, 'seed'>; bid?: string; ask?: string; last?: string; updatedAt: string | null }> {
    return [...this.catalog.values()].map(({ seed: _seed, ...market }) => {
      const price = this.prices.get(market.ticker);
      return { market, bid: price?.bid, ask: price?.ask, last: price?.last, updatedAt: price?.delta.updatedAt ?? null };
    });
  }

  /**
   * Writes this hour's prices for the 2026 markets to market_snapshots once per hour, only while the
   * socket is live so a stale board is never recorded as current. Returns rows written.
   */
  async captureHour(now = new Date()): Promise<number> {
    const hour = hourStart(now);
    if (!this.writeSnapshots || this.status !== 'live' || this.capturedHour >= hour.getTime()) return 0;
    this.capturedHour = hour.getTime();
    // Followed events (2028 and later) go to market_ticks only, so hourly history and movers stay the 2026 record.
    const inputs = this.priceInputs().filter(({ market }) => !market.followed);
    try {
      const written = await this.writeSnapshots(inputs, hour, now);
      // 0 after a restart mid-hour just means this hour was already stored.
      console.log(`🗂️  Kalshi snapshots: ${written} new markets for ${hour.toISOString()}${written === 0 ? ' (hour already stored or no priced markets)' : ''}`);
      return written;
    } catch (error) {
      this.capturedHour = 0; // Retry on the next check.
      console.error('⚠️  Kalshi snapshot write failed:', safeErrorText(error));
      return 0;
    }
  }

  private async refreshCatalog(): Promise<void> {
    let delay = CATALOG_REFRESH_MS;
    try {
      const { markets: found, failed, error } = await buildCatalog(env.KALSHI_REST_URL, getJson, (note) => {
        if (this.catalogNotes.has(note)) return;
        this.catalogNotes.add(note);
        console.log(catalogNoteLine(note));
      }, env.KALSHI_TRACKED_EVENTS);
      const candidates = await this.raceCandidates().catch((error) => {
        console.warn('⚠️  Could not load candidates for Kalshi party matching:', safeErrorText(error));
        return new Map<string, RaceCandidateName[]>();
      });
      const markets = mergePartialCatalog(assignParties(found, candidates), failed > 0 ? [...this.catalog.values()] : []);
      if (failed > 0) {
        console.error(`⚠️  Kalshi catalog refresh incomplete: ${failed} lookup(s) failed (${error}); kept the previous markets for them, retrying in 5 minutes`);
        delay = CATALOG_RETRY_MS;
      }
      const relabelled = markets.some((market) => {
        const previous = this.catalog.get(market.ticker);
        return previous !== undefined && (previous.party !== market.party || previous.race !== market.race);
      });
      const added = this.setCatalog(markets);
      const races = new Set(markets.map((market) => market.race)).size;
      console.log(`📈 Kalshi catalog: ${markets.length} markets across ${races} races (${added.length} new)`);
      // A partial catalog would list races as missing that were only not looked up.
      if (failed === 0) this.logMissingSeats(markets);
      if (added.length > 0 || relabelled) {
        this.subscribe(added);
        this.emit('snapshot');
      }
    } catch (error) {
      console.error('⚠️  Kalshi catalog refresh failed:', safeErrorText(error));
      delay = CATALOG_RETRY_MS;
    }
    if (!this.stopped) this.after(delay, () => void this.refreshCatalog());
  }

  /** Lists House and Senate races on the ballot with no Kalshi market, whenever that list changes. */
  private logMissingSeats(markets: CatalogMarket[]): void {
    const covered = new Set(markets.map((market) => market.race));
    const missing = (ballotRaces(2026) ?? [])
      .map((race) => (race.officeType === 'SENATE' ? `${race.state}-SEN` : `${race.state}-${race.district}`))
      .filter((race) => !covered.has(race));
    const list = missing.join(', ');
    if (list === this.missingSeats) return;
    this.missingSeats = list;
    console.log(`📈 Kalshi has no open market for ${missing.length} race(s) on the ballot${missing.length ? `: ${list}` : ''}`);
    // Delegates have no markets at all; for the rest, the tickers looked up, to search kalshi.com for.
    for (const race of missing.filter((code) => isStateCode(code.slice(0, 2)))) {
      console.log(`📈 Kalshi: no open market for ${race}; looked for ${tickersTried(race).join(', ')}`);
    }
  }

  private connect(): void {
    if (this.stopped || !this.key) return;
    let socket: WebSocket;
    try {
      const path = new URL(env.KALSHI_WS_URL).pathname;
      socket = new WebSocket(env.KALSHI_WS_URL, {
        headers: authHeaders(this.keyId, this.key, 'GET', path), handshakeTimeout: this.handshakeTimeoutMs, maxPayload: MAX_MESSAGE_BYTES,
      });
    } catch (error) {
      console.error('❌ Could not open the Kalshi WebSocket:', safeErrorText(error));
      this.setStatus('degraded');
      this.after(MAX_BACKOFF_MS, () => this.connect());
      return;
    }
    this.socket = socket;
    this.subscribed.clear();

    socket.on('open', () => {
      this.attempt = 0;
      this.lastSeenAt = Date.now();
      this.subscribe([...this.catalog.keys()]);
      this.setStatus('live');
      console.log('📡 Kalshi WebSocket live');
    });
    socket.on('message', (data) => this.receive(data));
    socket.on('pong', () => { this.lastSeenAt = Date.now(); });
    socket.on('unexpected-response', (_request, response) => {
      console.error(`❌ Kalshi WebSocket handshake rejected (${response.statusCode}); check KALSHI_API_KEY_ID and the private key.`);
      socket.terminate();
    });
    socket.on('error', (error) => console.error('⚠️  Kalshi WebSocket:', error.message));
    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.stopped) return;
      this.setStatus('degraded');
      const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.attempt++);
      this.after(backoff / 2 + Math.random() * (backoff / 2), () => this.connect());
    });
  }

  /** One message from the socket. Never throws: an error inside a socket event would end the whole API process. */
  private receive(data: WebSocket.RawData): void {
    this.lastSeenAt = Date.now();
    try {
      const message: unknown = JSON.parse(data.toString());
      if (!isObject(message) || !isObject(message.msg)) return;
      // The ticker's own fields are checked where they are read, since each can be missing or odd by itself.
      if (message.type === 'ticker') this.applyTicker(message.msg as TickerMessage);
      else if (message.type === 'error') console.error('⚠️  Kalshi WebSocket error:', plainText(message.msg.code), plainText(message.msg.msg));
    } catch (error) {
      // Once a minute, so a run of bad messages can't fill the log.
      if (Date.now() - this.badMessageLoggedAt < 60_000) return;
      this.badMessageLoggedAt = Date.now();
      console.error('⚠️  Kalshi WebSocket: skipped a message that could not be read:', error instanceof Error ? error.name : 'unknown error');
    }
  }

  private subscribe(tickers: string[]): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const fresh = tickers.filter((ticker) => !this.subscribed.has(ticker));
    for (let index = 0; index < fresh.length; index += SUBSCRIBE_CHUNK) {
      const chunk = fresh.slice(index, index + SUBSCRIBE_CHUNK);
      socket.send(JSON.stringify({ id: this.nextCommandId++, cmd: 'subscribe', params: { channels: ['ticker'], market_tickers: chunk } }));
      chunk.forEach((ticker) => this.subscribed.add(ticker));
    }
  }

  private heartbeat(): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (Date.now() - this.lastSeenAt > HEARTBEAT_MS * 2.5) {
      console.warn('⚠️  Kalshi WebSocket went quiet; reconnecting.');
      socket.terminate();
      return;
    }
    socket.ping();
  }

  private flush(): void {
    if (this.pending.size === 0) return;
    const deltas = [...this.pending.values()];
    this.pending.clear();
    this.emit('quotes', deltas);
  }

  private setStatus(status: FeedStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.emit('status', status);
  }

  private every(ms: number, run: () => void): void {
    const timer = setInterval(run, ms);
    timer.unref();
    this.timers.add(timer);
  }

  private after(ms: number, run: () => void): void {
    const timer = setTimeout(() => { this.timers.delete(timer); run(); }, ms);
    timer.unref();
    this.timers.add(timer);
  }
}

/**
 * A refresh with failed lookups adds what it found but drops nothing: markets it could not
 * look up are kept from the previous catalog, so the board never loses a race to a 429.
 */
export function mergePartialCatalog(found: CatalogMarket[], previous: CatalogMarket[]): CatalogMarket[] {
  const seen = new Set(found.map((market) => market.ticker));
  return [...found, ...previous.filter((market) => !seen.has(market.ticker))];
}

export const kalshiLiveFeed = new KalshiLiveFeed();

export function getLiveEventQuotes(eventTicker: string) {
  return kalshiLiveFeed.eventQuotes(eventTicker);
}
