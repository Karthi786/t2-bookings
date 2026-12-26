import { getRedisClient, isRedisReady } from './redis';

export interface CacheClientLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
}

const KEY_PREFIX = 't2:v1';
const inflightFetches = new Map<string, Promise<unknown>>();

function resolveClient(override?: CacheClientLike | null): CacheClientLike | null {
  if (override !== undefined) return override;
  if (!isRedisReady()) return null;
  return getRedisClient();
}

export const CACHE_KEYS = {
  destinations: `${KEY_PREFIX}:destinations`,
  packagesList: (filterKey: string) => `${KEY_PREFIX}:packages:list:${filterKey}`,
  packageMeta: (packageId: string) => `${KEY_PREFIX}:packages:meta:${packageId}`,
  dashboardSummary: `${KEY_PREFIX}:dashboard:summary`,
};

/**
 * Cache-aside helper with single-flight concurrency protection (prevents cache
 * stampedes) and graceful fallback to the PostgreSQL fetcher if Redis fails.
 *
 * SECURITY: Never pass customer PII, auth tokens, passwords, payments, GST,
 * enquiries, or employee profiles into this cache.
 */
export async function getOrSetCache<T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
  clientOverride?: CacheClientLike | null
): Promise<{ data: T; hit: boolean }> {
  const client = resolveClient(clientOverride);
  const safeTtl = Math.max(5, Math.min(3600, Math.floor(ttlSeconds)));

  if (client) {
    try {
      const cached = await client.get(key);
      if (cached !== null) {
        return { data: JSON.parse(cached) as T, hit: true };
      }
    } catch {
      // Fall through gracefully to PostgreSQL fetcher
    }
  }

  // Single-flight deduplication across concurrent misses for the same key
  const existingFlight = inflightFetches.get(key) as Promise<T> | undefined;
  if (existingFlight) {
    const data = await existingFlight;
    return { data, hit: false };
  }

  const flight = fetcher();
  inflightFetches.set(key, flight);

  try {
    const fresh = await flight;
    if (client) {
      try {
        await client.set(key, JSON.stringify(fresh), 'EX', safeTtl);
      } catch {
        // Cache write failure must never fail the API read
      }
    }
    return { data: fresh, hit: false };
  } finally {
    inflightFetches.delete(key);
  }
}

export async function deleteCacheKeys(
  keys: string[],
  clientOverride?: CacheClientLike | null
): Promise<void> {
  if (keys.length === 0) return;
  const client = resolveClient(clientOverride);
  if (!client) return;
  try {
    await client.del(...keys);
  } catch {
    // Cache invalidation error must not break writes
  }
}

export async function invalidatePackageCaches(
  packageId?: string,
  clientOverride?: CacheClientLike | null
): Promise<void> {
  const keys = [
    CACHE_KEYS.destinations,
    CACHE_KEYS.packagesList('all'),
    CACHE_KEYS.packagesList('active'),
    CACHE_KEYS.packagesList('draft'),
    CACHE_KEYS.packagesList('inactive'),
    CACHE_KEYS.dashboardSummary,
  ];
  if (packageId) {
    keys.push(CACHE_KEYS.packageMeta(packageId));
  }
  await deleteCacheKeys(keys, clientOverride);
}

export async function invalidateDashboardCache(
  clientOverride?: CacheClientLike | null
): Promise<void> {
  await deleteCacheKeys([CACHE_KEYS.dashboardSummary], clientOverride);
}
