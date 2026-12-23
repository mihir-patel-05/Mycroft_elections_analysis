import type { Socket } from 'node:net';
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { getPredictionMarkets, isStateCode, knownStateCode } from '../services/prediction-markets.service.js';
import { kalshiLiveFeed, type FeedStatus, type PriceDelta } from '../services/kalshi/live-feed.js';
import { getMovers, historyWindow, MarketHistoryCache, parseRaceKey, type RaceRef } from '../services/kalshi/history.js';
import { CACHE_POLICIES, cache } from '../utils/v1-http.js';
import { clientKey, rateLimitKey } from '../utils/client-key.js';

const router = Router();
const MAX_STREAM_CLIENTS = 2000;
// The page shares one stream per tab; this leaves room for several tabs or a shared
// office IP, but stops one client from taking every slot.
const MAX_STREAM_CLIENTS_PER_IP = 10;
const STREAM_PING_MS = 20_000;
// Several full boards. A visitor who keeps up never has more than one waiting.
export const MAX_STREAM_BACKLOG_BYTES = 4 * 1024 * 1024;
// A forgotten tab, or one held open on purpose, gives its slot up now and then. The spread keeps tabs from all
// reconnecting together.
const STREAM_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const DISTRICT_NUMBERS = Array.from({ length: 53 }, (_, index) => String(index + 1).padStart(2, '0'));
let streamClients = 0;
const streamClientsByIp = new Map<string, number>();

/** Streams open now, for tests. */
export const streamClientCount = () => streamClients;

/**
 * The board as JSON, turned into text once for everyone who asks within a second. Any price or status the feed sends
 * out makes it stale at once, so a new visitor never starts behind the updates that follow.
 */
let boardText: { at: number; text: string } | null = null;
const board = () => {
  if (!boardText || Date.now() - boardText.at > 1_000) boardText = { at: Date.now(), text: JSON.stringify(kalshiLiveFeed.snapshot()) };
  return boardText.text;
};

/** Every open stream's `write`. Each update is turned into text once and handed to all of them. */
const streams = new Set<(frame: string) => void>();
const frame = (event: string, json: string) => `event: ${event}\ndata: ${json}\n\n`;
const broadcast = (event: string, json: () => string) => {
  boardText = null;
  if (streams.size === 0) return;
  const text = frame(event, json());
  for (const write of streams) write(text);
};
kalshiLiveFeed.on('snapshot', () => broadcast('snapshot', board));
kalshiLiveFeed.on('quotes', (quotes: PriceDelta[]) => broadcast('quotes', () => JSON.stringify(quotes)));
kalshiLiveFeed.on('status', (status: FeedStatus) => broadcast('status', () => JSON.stringify({ status })));

/** Every Kalshi market we track, with its latest price. The stream sends a fresh board on connect. */
router.get('/kalshi/board', cache('live'), (_req, res) => {
  res.type('application/json').send(board());
});

// The stream is outside the public rate limit (public-rate-limit.ts), and each new one sends the whole board. An
// address may hold ten streams, so this is every one of them reopened three times a minute.
const connectLimiter = rateLimit({
  keyGenerator: rateLimitKey,
  windowMs: 60 * 1000,
  max: 30,
  message: { error: 'Too many new live connections, please try again in a minute.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * What to run when a connection closes. One listener each, however many streams share the connection: Node warns about
 * a leak past ten.
 */
const onDisconnect = new WeakMap<Socket, Set<() => void>>();
function cleanupsFor(socket: Socket): Set<() => void> {
  let cleanups = onDisconnect.get(socket);
  if (!cleanups) {
    const all = cleanups = new Set<() => void>();
    onDisconnect.set(socket, all);
    socket.once('close', () => { for (const cleanup of all) cleanup(); });
  }
  return cleanups;
}

/**
 * Server-Sent Events: `snapshot` (full board) on connect and whenever the catalog
 * gains markets, `quotes` (changed prices, at most once a second), and `status`.
 * Never cached, compressed or buffered: a CDN or proxy holding it would freeze the prices.
 */
router.get('/kalshi/stream', cache('stream'), connectLimiter, (req, res) => {
  // The visitor may have left while earlier middleware ran; nothing would free a slot taken now.
  const { socket } = req;
  if (res.destroyed || socket.destroyed) return;
  if (streamClients >= MAX_STREAM_CLIENTS) return res.status(503).json({ error: 'Too many live connections' });
  const ip = clientKey(req.ip);
  const fromIp = streamClientsByIp.get(ip) ?? 0;
  if (fromIp >= MAX_STREAM_CLIENTS_PER_IP) return res.status(429).json({ error: 'Too many live connections from this address' });
  streamClients++;
  streamClientsByIp.set(ip, fromIp + 1);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': CACHE_POLICIES.stream,
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const write = (text: string) => {
    if (res.destroyed || res.writableEnded) return;
    res.write(text);
    // Someone who stopped reading would otherwise have every later update queued for them in memory.
    if (res.writableLength > MAX_STREAM_BACKLOG_BYTES) socket.destroy();
  };
  // Spread out, so browsers cut off together by a deploy don't all come back in the same second.
  write(`retry: ${4000 + Math.round(Math.random() * 4000)}\n\n`);
  write(frame('snapshot', board()));
  streams.add(write);
  const ping = setInterval(() => write(': ping\n\n'), STREAM_PING_MS);
  // The browser opens a new stream on its own, after a second instead of the usual five.
  const expiry = setTimeout(() => {
    res.end('retry: 1000\n\n');
    // Someone who isn't reading never receives the end, and would keep the slot.
    setTimeout(() => { if (!closed) socket.destroy(); }, 10_000).unref();
  }, STREAM_MAX_AGE_MS * (1 + Math.random() / 4));
  let closed = false;
  const cleanups = cleanupsFor(socket);
  const cleanup = () => {
    if (closed) return;
    closed = true;
    cleanups.delete(cleanup);
    clearInterval(ping);
    clearTimeout(expiry);
    streams.delete(write);
    streamClients--;
    const remaining = (streamClientsByIp.get(ip) ?? 1) - 1;
    if (remaining > 0) streamClientsByIp.set(ip, remaining);
    else streamClientsByIp.delete(ip);
  };
  // On the response, not the request: a request whose body has already been read has emitted its `close` by now. And on
  // the connection: a response that waits behind an earlier one on it never emits `close`.
  res.on('close', cleanup);
  cleanups.add(cleanup);
});

const MAX_HISTORY_RACES = 60;
// 60 races over 14 days. A longer window takes fewer races, so no one request reads months of hourly prices.
const MAX_HISTORY_RACE_DAYS = 840;
const marketHistory = new MarketHistoryCache(prisma);

/** `race=PA-07,PA-SEN,US-HOUSE&days=14` */
export const historyQuery = z.object({
  race: z.string().transform((value, ctx) => {
    const keys = [...new Set(value.split(',').map((key) => key.trim().toUpperCase()).filter(Boolean))];
    if (keys.length === 0 || keys.length > MAX_HISTORY_RACES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Give 1 to ${MAX_HISTORY_RACES} races` });
      return z.NEVER;
    }
    const refs: RaceRef[] = [];
    for (const key of keys) {
      const ref = parseRaceKey(key);
      if (!ref) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Unknown race ${key}` });
        return z.NEVER;
      }
      refs.push(ref);
    }
    return refs;
  }),
  days: z.coerce.number().int().min(1).max(30).default(14),
}).refine(({ race, days }) => race.length * historyWindow(days) <= MAX_HISTORY_RACE_DAYS, {
  message: 'Give fewer races for a window this long',
});

/** `window=24h|7d&state=PA&limit=10` */
export const moversQuery = z.object({
  window: z.enum(['24h', '7d']).default('24h'),
  state: z.string().transform((value) => value.toUpperCase()).refine(isStateCode, 'Invalid state').optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const SOURCE = { name: 'Kalshi', note: 'Hourly market prices from Kalshi. Traded prices, not forecasts or results. Hours with no stored price are gaps.' };

// Snapshots are written once an hour, so a five-minute CDN cache loses nothing.
const hourly = cache('standard');
const historyEnabled = (_req: Request, res: Response, next: NextFunction) => {
  if (!env.MARKET_HISTORY_ENABLED) return res.status(404).json({ error: 'Market history is turned off' });
  next();
};

/** GET /api/prediction-markets/history?race=PA-07,PA-SEN&days=14 */
router.get('/history', hourly, historyEnabled, async (req, res) => {
  const parsed = historyQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid query' });
  try {
    res.json({ data: await marketHistory.get(parsed.data.race, parsed.data.days), source: SOURCE });
  } catch (error) {
    console.error('Market history failed:', error instanceof Error ? error.message : error);
    res.status(503).json({ error: 'Market history is unavailable' });
  }
});

/** GET /api/prediction-markets/movers?window=24h&state=PA&limit=10 */
router.get('/movers', hourly, historyEnabled, async (req, res) => {
  const parsed = moversQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid query' });
  try {
    res.json({ data: await getMovers(prisma, parsed.data), source: SOURCE });
  } catch (error) {
    console.error('Market movers failed:', error instanceof Error ? error.message : error);
    res.status(503).json({ error: 'Market movers are unavailable' });
  }
});

/** Current prices for a state or district: live, from the feed or Kalshi's REST API. */
router.get('/', cache('live'), async (req, res) => {
  const rawState = typeof req.query.state === 'string' ? req.query.state.toUpperCase() : null;
  const rawDistrict = typeof req.query.district === 'string' ? req.query.district.padStart(2, '0') : null;
  // Continue with our own copies of the checked values, so no client string reaches the Kalshi URL.
  const state = rawState === null ? null : knownStateCode(rawState);
  const district = rawDistrict === null ? null : DISTRICT_NUMBERS.find((known) => known === rawDistrict) ?? null;
  if (rawState !== null && !state) return res.status(400).json({ error: 'Invalid state' });
  if (rawDistrict !== null && (!state || !district)) {
    return res.status(400).json({ error: 'District requires a state and a number from 1 to 53' });
  }
  try {
    res.json(await getPredictionMarkets(state, district));
  } catch {
    res.status(503).json({ error: 'Prediction markets unavailable' });
  }
});

export default router;
