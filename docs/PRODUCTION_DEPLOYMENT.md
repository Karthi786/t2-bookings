# T2 Adventures OMS — Complete Production Deployment Guide

## 1. Architecture
- **Frontend**: Next.js 15 (`frontend/`) on **Vercel** (`main` → Production, other branches → Preview).
- **Backend**: Express + TypeScript (`backend/Dockerfile`) on **Render** (`Docker` runtime, `main`, `Auto-Deploy: After CI Checks Pass`).
- **Database & Auth**: **Supabase PostgreSQL + Supabase Auth** (email + password, email confirmations disabled).
- **Cache & Shared Rate Limits**: **Render Key Value (Valkey)** via private `REDIS_URL`.
- **Edge Security**: **Cloudflare** DNS, TLS, WAF, DDoS protection.
- **Monitoring**: **Sentry** (`T2 Adventures Web` + `T2 Adventures API`) and **Better Stack** (`/health/live`, `/health/ready`, frontend URL).

## 2. Production Environment Variables

### Backend (Render)
| Variable | Notes |
|---|---|
| `PORT` | `4000` |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` |
| `ALLOWED_ORIGINS` | Exact frontend URL with `https://`, no trailing `/` |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase anon/publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Backend-only secret** |
| `REDIS_URL` | Render Key Value **Internal** connection URL |
| `CACHE_TTL_DESTINATIONS` | `300` |
| `CACHE_TTL_PACKAGES` | `120` |
| `CACHE_TTL_DASHBOARD` | `60` |
| `SENTRY_DSN` | DSN from `T2 Adventures API` |
| `SENTRY_ENVIRONMENT` | `production` |
| `SENTRY_RELEASE` | Optional release/SHA |
| `SENTRY_TRACES_SAMPLE_RATE` | `0.1` |

### Frontend (Vercel)
| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_API_URL` | Render API base URL (`https://...`), no trailing `/` |
| `NEXT_PUBLIC_SENTRY_DSN` | DSN from `T2 Adventures Web` |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | `production` (or `preview`) |
| `NEXT_PUBLIC_SENTRY_RELEASE` | Optional release/SHA |
| `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | `0.1` |
| `SENTRY_ORG` / `SENTRY_PROJECT` / `SENTRY_AUTH_TOKEN` | Optional secret build-time source map upload only |

## 3. Deployment Order
1. **Supabase migrations**: Run pending SQL files in Supabase SQL Editor in exact order (`0001` through `0008`). Verify RLS is enabled on all tables.
2. **Render Key Value**: Provision Valkey instance in the same region as the backend service.
3. **Render Backend (Docker)**: Switch/configure service to Docker runtime (`rootDir: backend`, `dockerfilePath: ./Dockerfile`, `healthCheckPath: /health/live`), add env vars, set Auto-Deploy to **After CI Checks Pass**.
4. **Vercel Frontend**: Verify `rootDirectory: frontend`, set `NEXT_PUBLIC_API_URL` to the Render URL, deploy `main`.
5. **Render CORS**: Confirm `ALLOWED_ORIGINS` matches the exact `https://` Vercel domain (no trailing `/`).
6. **GitHub Actions & Branch Protection**: Push `.github/workflows/ci.yml`, require `backend`, `frontend`, and `docker-backend` checks on `main`.
7. **Sentry & Better Stack**: Create the 2 Sentry projects and 3 Better Stack HTTP monitors.

## 4. Verification Checklist
- [ ] `GET /health/live` returns `200 {"status":"ok"}`.
- [ ] `GET /health/ready` returns `200 {"status":"ready"}`.
- [ ] Login, logout, 15-day refresh persistence work end-to-end.
- [ ] Create package, category, departure, customer, booking, enquiry, and payment.
- [ ] Verify unauthenticated request to `/api/dashboard/summary` returns `401`.
- [ ] Verify `team` user cannot call `DELETE /api/customers/:id`, `DELETE /api/packages/:id`, or `/api/admin/*` (`403`).
- [ ] Confirm `redis_ready` in Render logs.
- [ ] Trigger test Sentry event (non-production) and verify PII scrubbing.
- [ ] Confirm Better Stack test email alert delivers.

## 5. Rollback Procedure
- **Vercel**: Open **Deployments** → pick previous `Ready` deployment → **Instant Rollback**.
- **Render**: Open **Events / Deploys** → select last known-good deploy → **Rollback to this deploy**.
- **Database**: Never run destructive rollbacks without taking a Supabase backup/point-in-time snapshot first; write forward-compatible fix migrations.

## 6. Backup & Recovery
- Enable **Supabase Automated Daily Backups** (or PITR on Pro plan).
- Periodically test restoring a backup into a separate non-production Supabase project and verify row counts across `profiles`, `packages`, `customers`, `bookings`, `payments`, and `enquiries`.
