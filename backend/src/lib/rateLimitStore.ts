import type { Store, IncrementResponse, Options } from 'express-rate-limit';
import { getRedisClient, isRedisReady } from './redis';

export interface RateLimitRedisLike {
  incr(key: string): Promise<number>;
  pttl(key: string): Promise<number>;
  pexpire(key: string, ttlMs: number): Promise<unknown>;
  decr(key: string): Promise<number>;
  del(key: string): Promise<unknown>;
}

/**
 * Shared Redis/Valkey-backed rate-limit store using the reusable `ioredis`
 * connection manager (`REDIS_URL`). Falls back gracefully to a bounded
 * per-process in-memory map when Redis is unconfigured or unreachable.
 */
export class HybridRateLimitStore implements Store {
  private windowMs = 60_000;
  public prefix: string;
  private localHits = new Map<string, { count: number; resetAt: number }>();
  private clientOverride?: RateLimitRedisLike | null;

  constructor(prefix: string, clientOverride?: RateLimitRedisLike | null) {
    this.prefix = prefix;
    this.clientOverride = clientOverride;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private resolveClient(): RateLimitRedisLike | null {
    if (this.clientOverride !== undefined) return this.clientOverride;
    if (!isRedisReady()) return null;
    return getRedisClient();
  }

  get isDistributed(): boolean {
    return this.resolveClient() !== null;
  }

  private redisKey(key: string): string {
    return `rl:${this.prefix}:${key}`;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const client = this.resolveClient();
    if (client) {
      try {
        const rKey = this.redisKey(key);
        const totalHits = await client.incr(rKey);
        let pttl = await client.pttl(rKey);
        if (pttl < 0 || totalHits === 1) {
          await client.pexpire(rKey, this.windowMs);
          pttl = this.windowMs;
        }
        return {
          totalHits,
          resetTime: new Date(Date.now() + pttl),
        };
      } catch {
        // Fall through gracefully to local bounded counter
      }
    }

    const now = Date.now();
    const existing = this.localHits.get(key);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + this.windowMs;
      this.localHits.set(key, { count: 1, resetAt });
      if (this.localHits.size > 10_000) {
        for (const [k, v] of this.localHits.entries()) {
          if (v.resetAt <= now) this.localHits.delete(k);
        }
      }
      return { totalHits: 1, resetTime: new Date(resetAt) };
    }

    existing.count += 1;
    return {
      totalHits: existing.count,
      resetTime: new Date(existing.resetAt),
    };
  }

  async decrement(key: string): Promise<void> {
    const client = this.resolveClient();
    if (client) {
      try {
        await client.decr(this.redisKey(key));
        return;
      } catch {
        // Fall through to local counter
      }
    }
    const existing = this.localHits.get(key);
    if (existing && existing.count > 0) {
      existing.count -= 1;
    }
  }

  async resetKey(key: string): Promise<void> {
    this.localHits.delete(key);
    const client = this.resolveClient();
    if (client) {
      try {
        await client.del(this.redisKey(key));
      } catch {
        // ignore
      }
    }
  }
}
