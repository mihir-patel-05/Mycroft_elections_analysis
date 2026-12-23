export interface LoadCacheOptions {
  ttlMs: number;
  /** The oldest answer is dropped past this many keys. */
  maxKeys?: number;
  /** Loads allowed to run at once; the rest wait their turn, so slow reads never take the whole database pool. */
  maxConcurrent?: number;
  /** Loads that may wait for a turn, 200 unless given. Past it `get` rejects with a TooBusyError. */
  maxWaiting?: number;
  /** The same for one visitor, when `get` is told who asks. */
  maxWaitingPerVisitor?: number;
  now?: () => number;
}

const MAX_WAITING_LOADS = 200;
/** A load that never ends gives up its turn after this long. */
const LOAD_TURN_MS = 30_000;

/** Too many loads are already waiting. A route answers it with `answerIfBusy` (utils/error-answers.ts). */
export class TooBusyError extends Error {
  override name = 'TooBusyError';
  constructor() {
    super('Too many reads are already waiting');
  }
}

/** One load's place in the queue. */
interface Turn {
  /** Who asked for it first. */
  visitor?: string;
  /** That visitor, and everyone who asked for the same key while it waited. */
  visitors: Set<string | undefined>;
  start?: () => void;
}

/**
 * Answers kept in memory for `ttlMs`. The read in progress is what is kept, so everyone who asks for the same key
 * while it runs shares one load. A failed load is not kept, so the next request tries again.
 */
export class LoadCache<T> {
  private readonly entries = new Map<string, { at: number; promise: Promise<T>; turn: Turn }>();
  private readonly waiting: Turn[] = [];
  private readonly running: Turn[] = [];

  constructor(private readonly options: LoadCacheOptions) {}

  /**
   * `key` must be built from checked parameters, never from the raw URL. With `visitor`, the next turn goes to someone
   * who has no load running, so one visitor's many questions don't hold up everybody else's. A load that
   * waits counts for everyone who asked for it.
   */
  get(key: string, load: () => Promise<T>, visitor?: string): Promise<T> {
    const now = (this.options.now ?? Date.now)();
    const hit = this.fresh(key, now);
    if (hit) {
      if (this.waiting.includes(hit.turn)) hit.turn.visitors.add(visitor);
      return hit.promise;
    }
    if (this.isFull(visitor)) return Promise.reject(new TooBusyError());

    const turn: Turn = { visitor, visitors: new Set([visitor]) };
    const promise = this.run(load, turn);
    // Removed first so a renewed key moves to the end: the front of the map is always the oldest.
    this.entries.delete(key);
    this.entries.set(key, { at: now, promise, turn });
    if (this.entries.size > (this.options.maxKeys ?? 500)) this.entries.delete(this.entries.keys().next().value!);
    promise.catch(() => {
      if (this.entries.get(key)?.promise === promise) this.entries.delete(key);
    });
    return promise;
  }

  /** Whether `get` would answer this key without a new load. */
  has(key: string): boolean {
    return this.fresh(key, (this.options.now ?? Date.now)()) !== undefined;
  }

  clear(): void {
    this.entries.clear();
  }

  private fresh(key: string, now: number) {
    const hit = this.entries.get(key);
    return hit && now - hit.at < this.options.ttlMs ? hit : undefined;
  }

  private isBusy(): boolean {
    return this.running.length >= (this.options.maxConcurrent ?? Infinity);
  }

  private isFull(visitor?: string): boolean {
    if (!this.isBusy()) return false;
    const { maxWaiting = MAX_WAITING_LOADS, maxWaitingPerVisitor = Infinity } = this.options;
    return this.waiting.length >= maxWaiting
      || (visitor !== undefined && this.waiting.filter((each) => each.visitor === visitor).length >= maxWaitingPerVisitor);
  }

  private async run(load: () => Promise<T>, turn: Turn): Promise<T> {
    // Whoever starts a waiting load has already counted it as running.
    if (this.isBusy()) await new Promise<void>((start) => { turn.start = start; this.waiting.push(turn); });
    else this.running.push(turn);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      this.running.splice(this.running.indexOf(turn), 1);
      this.startNext();
    };
    const timer = setTimeout(finish, LOAD_TURN_MS);
    timer.unref();
    try {
      return await load();
    } finally {
      clearTimeout(timer);
      finish();
    }
  }

  private startNext(): void {
    const hasNoneRunning = (visitor?: string) => !this.running.some(({ visitors }) => visitors.has(visitor));
    const other = this.waiting.findIndex(({ visitors }) => [...visitors].some(hasNoneRunning));
    const [next] = this.waiting.splice(Math.max(other, 0), 1);
    if (!next) return;
    this.running.push(next);
    next.start?.();
  }
}
