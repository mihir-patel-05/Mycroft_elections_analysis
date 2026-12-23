export interface LoadCacheOptions {
  ttlMs: number;
  /** The oldest answer is dropped past this many keys. */
  maxKeys?: number;
  /** Loads allowed to run at once; the rest wait their turn, so slow reads never take the whole database pool. */
  maxConcurrent?: number;
  now?: () => number;
}

/**
 * Answers kept in memory for `ttlMs`. The read in progress is what is kept, so everyone who asks for the same key
 * while it runs shares one load. A failed load is not kept, so the next request tries again.
 */
export class LoadCache<T> {
  private readonly entries = new Map<string, { at: number; promise: Promise<T> }>();
  private readonly waiting: Array<() => void> = [];
  private running = 0;

  constructor(private readonly options: LoadCacheOptions) {}

  /** `key` must be built from checked parameters, never from the raw URL. */
  get(key: string, load: () => Promise<T>): Promise<T> {
    const now = (this.options.now ?? Date.now)();
    const hit = this.entries.get(key);
    if (hit && now - hit.at < this.options.ttlMs) return hit.promise;

    const promise = this.run(load);
    // Removed first so a renewed key moves to the end: the front of the map is always the oldest.
    this.entries.delete(key);
    this.entries.set(key, { at: now, promise });
    if (this.entries.size > (this.options.maxKeys ?? 500)) this.entries.delete(this.entries.keys().next().value!);
    promise.catch(() => {
      if (this.entries.get(key)?.promise === promise) this.entries.delete(key);
    });
    return promise;
  }

  clear(): void {
    this.entries.clear();
  }

  private async run(load: () => Promise<T>): Promise<T> {
    if (this.running >= (this.options.maxConcurrent ?? Infinity)) {
      // The load that finishes hands its place over, so the count stays the same.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running++;
    }
    try {
      return await load();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
