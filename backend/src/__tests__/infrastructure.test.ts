import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CACHE_KEYS,
  getOrSetCache,
  invalidatePackageCaches,
  type CacheClientLike,
} from '../lib/cache';
import {
  HybridRateLimitStore,
  type RateLimitRedisLike,
} from '../lib/rateLimitStore';
import { scrubSentryEvent } from '../lib/sentry';

function createFakeRedis() {
  const store = new Map<string, { value: string; expiresAt: number }>();

  const prune = (key: string) => {
    const item = store.get(key);
    if (item && Date.now() >= item.expiresAt) {
      store.delete(key);
    }
  };

  const cacheClient: CacheClientLike = {
    async get(key) {
      prune(key);
      return store.get(key)?.value ?? null;
    },
    async set(key, value, _mode, ttlSeconds) {
      store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
      return 'OK';
    },
    async del(...keys) {
      for (const k of keys) store.delete(k);
      return keys.length;
    },
  };

  const rlClient: RateLimitRedisLike = {
    async incr(key) {
      prune(key);
      const current = Number(store.get(key)?.value ?? '0') + 1;
      const existingExp = store.get(key)?.expiresAt ?? Date.now() + 60_000;
      store.set(key, { value: String(current), expiresAt: existingExp });
      return current;
    },
    async pttl(key) {
      prune(key);
      const item = store.get(key);
      return item ? Math.max(0, item.expiresAt - Date.now()) : -2;
    },
    async pexpire(key, ttlMs) {
      const item = store.get(key);
      if (item) item.expiresAt = Date.now() + ttlMs;
      return 1;
    },
    async decr(key) {
      prune(key);
      const current = Math.max(0, Number(store.get(key)?.value ?? '0') - 1);
      const existingExp = store.get(key)?.expiresAt ?? Date.now() + 60_000;
      store.set(key, { value: String(current), expiresAt: existingExp });
      return current;
    },
    async del(key) {
      store.delete(key);
      return 1;
    },
  };

  return { store, cacheClient, rlClient };
}

test('cache-aside: hit, miss, expiry, invalidation, and stale prevention', async () => {
  const { store, cacheClient } = createFakeRedis();
  let dbCalls = 0;

  // Miss -> fetches from DB and caches
  const first = await getOrSetCache(
    CACHE_KEYS.destinations,
    60,
    async () => {
      dbCalls += 1;
      return ['Ladakh', 'Manali'];
    },
    cacheClient
  );
  assert.equal(first.hit, false);
  assert.deepEqual(first.data, ['Ladakh', 'Manali']);
  assert.equal(dbCalls, 1);

  // Hit -> serves from cache without calling DB
  const second = await getOrSetCache(
    CACHE_KEYS.destinations,
    60,
    async () => {
      dbCalls += 1;
      return ['Spiti'];
    },
    cacheClient
  );
  assert.equal(second.hit, true);
  assert.deepEqual(second.data, ['Ladakh', 'Manali']);
  assert.equal(dbCalls, 1);

  // Invalidation -> clears cached entry so next read pulls fresh DB data
  await invalidatePackageCaches('pkg-1', cacheClient);
  const third = await getOrSetCache(
    CACHE_KEYS.destinations,
    60,
    async () => {
      dbCalls += 1;
      return ['Ladakh', 'Manali', 'Spiti'];
    },
    cacheClient
  );
  assert.equal(third.hit, false);
  assert.deepEqual(third.data, ['Ladakh', 'Manali', 'Spiti']);
  assert.equal(dbCalls, 2);

  // Expiry simulation
  store.set(CACHE_KEYS.destinations, {
    value: JSON.stringify(['Stale']),
    expiresAt: Date.now() - 10,
  });
  const afterExpiry = await getOrSetCache(
    CACHE_KEYS.destinations,
    60,
    async () => {
      dbCalls += 1;
      return ['Fresh'];
    },
    cacheClient
  );
  assert.equal(afterExpiry.hit, false);
  assert.deepEqual(afterExpiry.data, ['Fresh']);
  assert.equal(dbCalls, 3);
});

test('cache-aside: single-flight deduplication and graceful Redis failure fallback', async () => {
  let dbCalls = 0;
  const failingRedis: CacheClientLike = {
    async get() {
      throw new Error('Redis connection refused');
    },
    async set() {
      throw new Error('Redis connection refused');
    },
    async del() {
      throw new Error('Redis connection refused');
    },
  };

  // Concurrent misses on the same key trigger only ONE fetcher call
  const [a, b] = await Promise.all([
    getOrSetCache(
      't2:v1:stampede-test',
      60,
      async () => {
        dbCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return { ok: true };
      },
      failingRedis
    ),
    getOrSetCache(
      't2:v1:stampede-test',
      60,
      async () => {
        dbCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return { ok: true };
      },
      failingRedis
    ),
  ]);

  assert.equal(dbCalls, 1);
  assert.deepEqual(a.data, { ok: true });
  assert.deepEqual(b.data, { ok: true });
});

test('shared rate limiting counts consistently across two simulated backend instances', async () => {
  const { rlClient } = createFakeRedis();
  const instanceA = new HybridRateLimitStore('shared-auth', rlClient);
  const instanceB = new HybridRateLimitStore('shared-auth', rlClient);
  instanceA.init({ windowMs: 60_000 } as never);
  instanceB.init({ windowMs: 60_000 } as never);

  assert.equal(instanceA.isDistributed, true);
  assert.equal(instanceB.isDistributed, true);

  const hit1 = await instanceA.increment('ip:203.0.113.5');
  const hit2 = await instanceB.increment('ip:203.0.113.5');
  const hit3 = await instanceA.increment('ip:203.0.113.5');
  assert.equal(hit1.totalHits, 1);
  assert.equal(hit2.totalHits, 2);
  assert.equal(hit3.totalHits, 3);

  await instanceA.resetKey('ip:203.0.113.5');
  const afterReset = await instanceB.increment('ip:203.0.113.5');
  assert.equal(afterReset.totalHits, 1);
});

test('rate limiter falls back safely to in-memory store when Redis fails', async () => {
  const brokenRedis: RateLimitRedisLike = {
    async incr() {
      throw new Error('ECONNRESET');
    },
    async pttl() {
      throw new Error('ECONNRESET');
    },
    async pexpire() {
      throw new Error('ECONNRESET');
    },
    async decr() {
      throw new Error('ECONNRESET');
    },
    async del() {
      throw new Error('ECONNRESET');
    },
  };

  const store = new HybridRateLimitStore('fallback-test', brokenRedis);
  store.init({ windowMs: 60_000 } as never);
  const first = await store.increment('ip:198.51.100.1');
  const second = await store.increment('ip:198.51.100.1');
  assert.equal(first.totalHits, 1);
  assert.equal(second.totalHits, 2);
});

test('Sentry event scrubber strips passwords, tokens, service-role keys, emails, and phones', () => {
  const scrubbed = scrubSentryEvent({
    message: 'Login failed for user@example.com with Bearer eyJhbGciOi.abc.def and +91 98765 43210',
    request: {
      cookies: { sid: 'secret-cookie' },
      headers: {
        authorization: 'Bearer eyJsecret',
        'content-type': 'application/json',
      },
      data: {
        password: 'SuperSecretPassword123',
        service_role_key: 'sb_secret_xyz',
        mobileNumber: '9876543210',
        transaction_reference: 'UTR123456',
        safeField: 'Ladakh Adventure',
      },
    },
    user: { id: 'user-123', email: 'private@example.com', username: 'alice' },
    exception: {
      values: [{ value: 'Contact 9876543210 or alice@example.com' }],
    },
  });

  const serialized = JSON.stringify(scrubbed);
  assert.ok(!serialized.includes('SuperSecretPassword123'));
  assert.ok(!serialized.includes('sb_secret_xyz'));
  assert.ok(!serialized.includes('eyJhbGciOi'));
  assert.ok(!serialized.includes('eyJsecret'));
  assert.ok(!serialized.includes('secret-cookie'));
  assert.ok(!serialized.includes('9876543210'));
  assert.ok(!serialized.includes('alice@example.com'));
  assert.ok(!serialized.includes('UTR123456'));
  assert.ok(serialized.includes('Ladakh Adventure'));
  assert.equal((scrubbed.user as { id?: string }).id, 'user-123');
});
