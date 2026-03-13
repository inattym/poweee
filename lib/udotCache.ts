/**
 * Simple in-memory cache with TTL for UDOT API responses.
 *
 * UDOT rate limit: 10 requests per 60 seconds.
 * By caching responses for a few minutes we collapse unlimited
 * client requests into at most one upstream call per TTL window.
 */

type CacheEntry<T> = {
  data: T;
  expiresAt: number; // Date.now() epoch ms
};

const store = new Map<string, CacheEntry<unknown>>();

/**
 * Return cached value if still valid, otherwise `null`.
 */
export function getCached<T>(key: string): T | null {
  const entry = store.get(key);

  if (!entry) return null;

  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }

  return entry.data as T;
}

/**
 * Store a value with a TTL in seconds.
 */
export function setCache<T>(key: string, data: T, ttlSeconds: number): void {
  store.set(key, {
    data,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}
