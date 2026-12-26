# Render Key Value (Valkey / Redis) Setup Guide

## 1. Architecture
- Client library: `ioredis` (single reusable connection manager in `backend/src/lib/redis.ts`).
- Reads `REDIS_URL` from backend environment variables (supports `redis://` and TLS `rediss://`).
- `lazyConnect`, `connectTimeout: 5000`, `commandTimeout: 3000`, `maxRetriesPerRequest: 1`, `enableOfflineQueue: false`, bounded exponential reconnect backoff.
- **Graceful fallback:** If `REDIS_URL` is unset or Redis is unreachable, reads fall back to PostgreSQL and rate limits fall back to a bounded in-memory store.

## 2. Provision Render Key Value (Manual Step)
1. Render Dashboard → **New +** → **Key Value**.
2. Name: `t2-adventures-cache` (same region as your API service for lowest latency).
3. Create instance and copy its **Internal Redis URL** (`redis://red-...:6379`).
4. Open your Render Web Service (`t2-adventures-api`) → **Environment** → add:
   - `REDIS_URL` = *(Internal Key Value connection URL)*
   - `CACHE_TTL_DESTINATIONS` = `300`
   - `CACHE_TTL_PACKAGES` = `120`
   - `CACHE_TTL_DASHBOARD` = `60`
5. Save (triggers restart). Confirm `redis_ready` appears in Render logs.

*(Reference blueprint is also included in `render.yaml`.)*

## 3. Cached Data & Key Convention (`backend/src/lib/cache.ts`)
| Key | Contents | Default TTL | Invalidated On |
|---|---|---:|---|
| `t2:v1:destinations` | Merged destination name list | `300s` | Package create/update/delete, `clear-data` |
| `t2:v1:packages:list:<status>` | Unfiltered package listings (incl. categories & departure batches) | `120s` | Package/category/departure create, update, deactivate, delete, `clear-data` |
| `t2:v1:dashboard:summary` | Pure aggregate KPI counts only (**no customer rows**) | `60s` | Package, customer, booking, payment, void, `clear-data` |

Single-flight promise deduplication prevents cache stampedes on concurrent misses.

### Explicitly NEVER Cached
- Customer personal details (names, phones, emails, notes)
- Auth tokens, refresh tokens, passwords
- Payment ledger rows, GST records, receipts
- Enquiries and employee profile PII

## 4. Shared Rate Limiting (`backend/src/lib/rateLimitStore.ts`)
Uses the same `ioredis` connection with `rl:<prefix>:<key>` keys across:
- `auth`: login, admin-login, register, refresh (`30 / 15m`)
- `search`: `/api/dashboard/analytics`, `/api/enquiries` (`60 / min`)
- `export`: `/api/exports` (`25 / 15m`)
- `api`: general API routes (`300 / 15m`)

## 5. Troubleshooting
- **Frequent `redis_error` logs:** Verify the Key Value service is in the **same Render region** and `REDIS_URL` is the **Internal** URL.
- **Stale counts after direct DB SQL edits:** Wait up to TTL (60–300s) or flush Redis keys with prefix `t2:v1:*` in Render Key Value shell.
