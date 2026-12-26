import Redis from 'ioredis';
import { getEnv } from '../config/env';
import { sanitizeLogValue } from './sanitize';

let redisClient: Redis | null = null;
let redisReady = false;
let initAttempted = false;

/**
 * Single reusable Valkey/Redis connection manager backed by `REDIS_URL`.
 * Safe no-op when `REDIS_URL` is unset so PostgreSQL remains authoritative.
 */
export function getRedisClient(): Redis | null {
  if (initAttempted) return redisClient;
  initAttempted = true;

  const env = getEnv();
  if (!env.REDIS_URL) {
    return null;
  }

  try {
    const client = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      connectTimeout: 5_000,
      commandTimeout: 3_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy(times) {
        if (times > 10) return null;
        return Math.min(times * 250, 3_000);
      },
    });

    client.on('ready', () => {
      redisReady = true;
      console.info(JSON.stringify({ level: 'info', event: 'redis_ready' }));
    });

    client.on('close', () => {
      redisReady = false;
    });

    client.on('end', () => {
      redisReady = false;
    });

    client.on('error', (err) => {
      redisReady = false;
      // Log safe error code/name only — never log REDIS_URL or credentials
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'redis_error',
          message: sanitizeLogValue(err instanceof Error ? err.name : 'RedisError'),
        })
      );
    });

    // Connect asynchronously without blocking server startup
    void client.connect().catch(() => {
      redisReady = false;
    });

    redisClient = client;
    return redisClient;
  } catch {
    redisReady = false;
    redisClient = null;
    return null;
  }
}

export function isRedisReady(): boolean {
  return Boolean(redisClient && redisReady && redisClient.status === 'ready');
}

export async function closeRedisClient(): Promise<void> {
  if (!redisClient) return;
  const client = redisClient;
  redisClient = null;
  redisReady = false;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export function resetRedisManagerForTests(): void {
  redisClient = null;
  redisReady = false;
  initAttempted = false;
}
