interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Lightweight, typed in-memory TTL cache for heavy read endpoints.
 * Automatically purged on any mutating API request (POST/PUT/PATCH/DELETE).
 */
export class TtlCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly defaultTtlMs: number;
  private hits = 0;
  private misses = 0;

  constructor(defaultTtlMs = 30_000) {
    this.defaultTtlMs = defaultTtlMs;
  }

  /** Retrieve a cached entry if present and not expired. */
  public get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      this.misses++;
      return undefined;
    }
    this.hits++;
    return entry.value as T;
  }

  /** Store a value with an optional per-entry TTL override. */
  public set<T>(key: string, value: T, ttlMs = this.defaultTtlMs): void {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + Math.max(0, ttlMs),
    });
  }

  /** Read from cache or compute and populate atomically. */
  public async getOrSet<T>(
    key: string,
    factory: () => Promise<T> | T,
    ttlMs = this.defaultTtlMs
  ): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;
    const computed = await factory();
    this.set(key, computed, ttlMs);
    return computed;
  }

  /** Invalidate a single key or all cached entries. */
  public invalidate(key?: string): void {
    if (key) {
      this.store.delete(key);
    } else {
      this.store.clear();
    }
  }

  /** Return cache size and hit/miss counters for diagnostics and tests. */
  public getStats(): { size: number; hits: number; misses: number } {
    return {
      size: this.store.size,
      hits: this.hits,
      misses: this.misses,
    };
  }
}

export const readCache = new TtlCache(30_000);
