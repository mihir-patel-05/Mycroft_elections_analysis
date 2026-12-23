/**
 * Every price change from the Kalshi socket, in market_ticks (F-20, #178).
 *
 * The socket hands each ticker message to `TickBuffer.push`, which only queues it: it never waits and never throws,
 * so a slow or down database can't hold up the feed. The feed's timer calls `flush`, which writes the queue in
 * batches with `createMany({ skipDuplicates })`. A failed batch goes back to the front of the queue for the next
 * flush (a full batch also flushes at once), unless a row in it is what the database refuses: then only that row is
 * left out. Past `maxQueue` rows the oldest are dropped and counted, so memory stays bounded.
 */
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { safeErrorText } from '../../utils/safe-error.js';
import { validPrice } from './shared.js';

/** The ticker channel's fields we keep (docs.kalshi.com/websockets/market-ticker). */
export interface TickerFields {
  market_ticker?: string;
  price_dollars?: string;
  yes_bid_dollars?: string;
  yes_ask_dollars?: string;
  volume_fp?: string;
  open_interest_fp?: string;
  dollar_volume?: number;
  ts_ms?: number;
  /** Deprecated seconds; used only when ts_ms is missing. */
  ts?: number;
}

export interface TickRow {
  marketTicker: string;
  ts: Date;
  seq: number;
  eventTicker: string;
  /** Fractions of a dollar to 4 places; null when Kalshi sent none, or 0 or 1 ("no quote"). Never 0. */
  yesBid: number | null;
  yesAsk: number | null;
  lastPrice: number | null;
  volume: number | null;
  openInterest: number | null;
  dollarVolume: bigint | null;
  receivedAt: Date;
}

export type TickWriter = (rows: TickRow[]) => Promise<number>;

const price = (value: unknown) => {
  const fraction = validPrice(value);
  return fraction === null ? null : Math.round(fraction * 10_000) / 10_000;
};
/** The columns hold 18 digits before the point. */
const MAX_AMOUNT = 1e18;
const amount = (value: unknown) => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const number = Number(value);
  return value !== '' && number >= 0 && number < MAX_AMOUNT ? number : null;
};
/** No market is older than Kalshi itself, and its clock is never a day ahead of ours. */
const OLDEST_TICK_MS = Date.UTC(2020, 0, 1);
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000;
/** Kalshi's time for a message, or the time it reached us when it sent none or one that can't be right. */
export function tickTime(message: TickerFields, receivedAt: Date): Date {
  for (const ms of [message.ts_ms, typeof message.ts === 'number' ? message.ts * 1000 : undefined]) {
    if (typeof ms === 'number' && ms >= OLDEST_TICK_MS && ms <= receivedAt.getTime() + FUTURE_SLACK_MS) return new Date(ms);
  }
  return receivedAt;
}
const whole = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null);

/** One row from one ticker message, before its `seq` is known. Kalshi's time, else the time it reached us. */
export function tickRow(message: TickerFields, eventTicker: string, receivedAt: Date): Omit<TickRow, 'seq'> | null {
  if (!message.market_ticker) return null;
  return {
    marketTicker: message.market_ticker,
    ts: tickTime(message, receivedAt),
    eventTicker,
    yesBid: price(message.yes_bid_dollars),
    yesAsk: price(message.yes_ask_dollars),
    lastPrice: price(message.price_dollars),
    volume: amount(message.volume_fp),
    openInterest: amount(message.open_interest_fp),
    dollarVolume: whole(message.dollar_volume),
    receivedAt,
  };
}

/** The database is fine but can't store something in the batch, so writing the same batch again would fail forever. */
function isBadData(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code } = error as { code?: unknown };
  return error.name === 'PrismaClientValidationError'
    // Value too long, invalid, or out of range.
    || (typeof code === 'string' && ['P2000', 'P2006', 'P2007', 'P2020', 'P2033'].includes(code))
    // Prisma passes on PostgreSQL's data errors (class 22) and its own conversion errors without a code.
    || (error.name === 'PrismaClientUnknownRequestError' && /code: "22\w{3}"|Could not convert argument value/.test(error.message));
}

export interface TickBufferOptions {
  /** Rows per insert. */
  maxBatch: number;
  /** Rows held while the database is unreachable; the oldest beyond this are dropped. */
  maxQueue: number;
}

export class TickBuffer {
  /** Rows dropped because the queue was full, since the process started. */
  dropped = 0;
  /** Rows the database took, since the process started (duplicates it skipped are not counted). */
  written = 0;
  /** Rows left out because the database can't store them, since the process started. */
  rejected = 0;
  private queue: TickRow[] = [];
  private last = new Map<string, { ts: number; seq: number; yesBid: number | null; yesAsk: number | null; lastPrice: number | null }>();
  private flushing: Promise<number> | null = null;
  private droppedLogged = 0;

  constructor(
    private readonly write: TickWriter,
    private readonly options: TickBufferOptions = { maxBatch: 500, maxQueue: 50_000 },
  ) {}

  get size(): number {
    return this.queue.length;
  }

  /**
   * Queues a tick. A tick whose bid, ask and last price all match the market's previous one is a size or volume
   * change, not a price change, and is not stored. Returns whether the row was queued.
   */
  push(row: Omit<TickRow, 'seq'> | null): boolean {
    if (!row) return false;
    const previous = this.last.get(row.marketTicker);
    if (previous && previous.yesBid === row.yesBid && previous.yesAsk === row.yesAsk && previous.lastPrice === row.lastPrice) return false;
    const ts = row.ts.getTime();
    const seq = previous && previous.ts === ts ? previous.seq + 1 : 0;
    this.last.set(row.marketTicker, { ts, seq, yesBid: row.yesBid, yesAsk: row.yesAsk, lastPrice: row.lastPrice });
    this.queue.push({ ...row, seq });
    this.trim();
    // A burst writes as soon as a batch is full instead of waiting for the timer.
    if (this.queue.length >= this.options.maxBatch) void this.flush();
    return true;
  }

  /** Writes everything queued. Never throws; a failed batch is kept for the next flush. Returns rows written. */
  flush(): Promise<number> {
    this.flushing ??= this.writeQueued().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async writeQueued(): Promise<number> {
    let written = 0;
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.options.maxBatch);
      try {
        written += await this.writeBatch(batch);
      } catch (error) {
        this.queue.unshift(...batch);
        this.trim();
        console.error(`⚠️  Kalshi tick write failed; ${this.queue.length} ticks waiting:`, safeErrorText(error));
        break;
      }
    }
    this.written += written;
    if (this.dropped > this.droppedLogged) {
      console.error(`⚠️  Kalshi ticks: dropped ${this.dropped - this.droppedLogged} of the oldest waiting ticks (queue full at ${this.options.maxQueue})`);
      this.droppedLogged = this.dropped;
    }
    return written;
  }

  /** One batch. When a row in it can't be stored, halves it until only that row is left out. Throws when the database is the problem. */
  private async writeBatch(batch: TickRow[]): Promise<number> {
    try {
      return await this.write(batch);
    } catch (error) {
      if (!isBadData(error)) throw error;
      if (batch.length === 1) {
        this.rejected += 1;
        console.error(`⚠️  Kalshi tick for ${batch[0].marketTicker} left out; the database can't store it: ${safeErrorText(error)}`);
        return 0;
      }
      const half = Math.ceil(batch.length / 2);
      return await this.writeBatch(batch.slice(0, half)) + await this.writeBatch(batch.slice(half));
    }
  }

  private trim(): void {
    const over = this.queue.length - this.options.maxQueue;
    if (over <= 0) return;
    this.queue.splice(0, over);
    this.dropped += over;
  }
}

/** Inserts only; a tick already stored (same market, time and seq, e.g. resent after a reconnect) is skipped. */
export function marketTickWriter(db: Pick<PrismaClient, 'marketTick'> = prisma): TickWriter {
  return async (rows) => {
    const { count } = await db.marketTick.createMany({ data: rows, skipDuplicates: true });
    return count;
  };
}
