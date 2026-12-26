# T2 Adventures OMS — Infrastructure Verification Report

**Date:** 2026-12-26  
**Scope:** Docker, Redis / Valkey, GitHub Actions CI/CD, and complete regression verification  
**Mode:** Local execution & testing + read-only dashboard inspection (no code pushed, no migrations run, no production deployments triggered, no credentials exposed).

---

## 1. Summary Classification Table

### Docker (`backend/Dockerfile`)
| Check | Status | Evidence |
|---|---|---|
| Docker Desktop availability | **PASS** | Engine running (`ServerVersion=29.10.2 OS=Docker Desktop Arch=x86_64`) |
| Docker Desktop version / warning | **PASS (update recommended)** | `Docker version 29.10.2, build 57d3ebd`; outdated-version warning did **not** affect building or running the container. Update when convenient for routine patches. |
| Docker image build (`t2-adventures-api:local`) | **PASS** | `docker build -t t2-adventures-api:local ./backend` exited `0` (multi-stage `node:22-alpine`, `477.66 MB` unpacked size) |
| Non-root runtime user | **PASS** | `docker exec t2-api-verify id` → `uid=100(appuser) gid=101(appgroup)` |
| No secrets / `.env` / `src/` in image | **PASS** | `/app` contains only `assets/t2-logo.png`, `dist/`, `node_modules/`, `package.json` (`NO_DOTENV_CONFIRMED`, `NO_SRC_CONFIRMED`) |
| Container startup & logs | **PASS** | Clean JSON `{"level":"info","event":"server_started","service":"t2-adventures-api","port":4000,"env":"production",...}`; zero startup errors |
| Local `GET /health/live` | **PASS** | HTTP `200`, `{"status":"ok"}` |
| Local `GET /health` | **PASS** | HTTP `200`, `{"status":"ok","service":"t2-adventures-api"}` |
| Local `GET /health/ready` (dummy Supabase URL) | **PASS** | HTTP `503` (safe failure; zero DB/URL/secret leak) |
| Local unauthenticated `/api/dashboard/summary` | **PASS** | HTTP `401` |
| Graceful `SIGTERM` shutdown & cleanup | **PASS** | Logged `{"level":"info","event":"server_shutdown_started","signal":"SIGTERM",...}`; temporary container removed |

### Redis / Valkey (`backend/src/lib/redis.ts`, `cache.ts`, `rateLimitStore.ts`)
| Check | Status | Evidence |
|---|---|---|
| `REDIS_URL` config & client initialization | **PASS** | `env.ts` validates optional `REDIS_URL`; `redis.ts` uses single reusable `ioredis` connection (`lazyConnect`, `connectTimeout: 5000`, `commandTimeout: 3000`, `maxRetriesPerRequest: 1`, `enableOfflineQueue: false`) |
| Cache hit & miss | **PASS (local unit test)** | `cache-aside: hit, miss, expiry, invalidation, and stale prevention` passed |
| TTL expiration | **PASS (local unit test)** | Expired entry bypassed and refreshed from fetcher |
| Cache invalidation | **PASS (local unit test)** | `invalidatePackageCaches()` clears keys after package/category/departure mutations |
| Cache stampede protection | **PASS (local unit test)** | Single-flight promise deduplication confirmed (`dbCalls === 1` for concurrent misses) |
| Shared rate limiting across instances | **PASS (local unit test)** | Two simulated instances share atomic counters via Redis mock (`1 → 2 → 3`) |
| Graceful Redis failure fallback | **PASS (local unit test)** | Cache falls back to PostgreSQL fetcher; rate limiter falls back to bounded in-memory map |
| Data protection (no PII cached) | **PASS** | `dashboard.ts` splits non-PII `getDashboardSummaryStats()` (cached) from fresh `getRecentBookings(8)` (never cached) |
| Render Key Value instance (`t2-adventures-cache-prod`) | **PASS (observed)** | Read-only Render check: `Available`, `Valkey 8.1.13`, region `Virginia`, `Free` plan |
| Live Render backend Redis connection (`redis_ready` log) | **NOT VERIFIED** | Live Render backend (`t2-bookings`, `srv-dckkfbss728c73bmrjv0`) is currently running commit **`45aaa25` (`fix vercel font build`)**, which **does not yet contain** the uncommitted Redis integration code (`ioredis`, `redis.ts`, `cache.ts`). Neither `redis_ready` nor `redis_error` appears in live logs yet. |

### GitHub Actions CI/CD & Render Configuration
| Check | Status | Evidence |
|---|---|---|
| `.github/workflows/ci.yml` structure | **PASS (local inspection)** | Contains `backend`, `frontend`, and `docker-backend` jobs; `permissions: contents: read`; `concurrency` cancellation; frozen `npm ci`; Node `22`; no secrets on PRs; no duplicate deploy workflow |
| `render.yaml` Blueprint structure | **PASS (local inspection)** | Valid reference spec (`runtime: docker`, `rootDir: backend`, `dockerfilePath: ./Dockerfile`, `healthCheckPath: /health/live`, `autoDeploy: false`, Valkey `keyvalue` reference). Note: existing Render service is named `t2-bookings` and existing Key Value instance is named `t2-adventures-cache-prod`. |
| Local `backend` CI commands (`typecheck`, `build`, `test`) | **PASS** | All exited `0`; **29/29** tests passed |
| Local `frontend` CI commands (`typecheck`, `build`) | **PASS** | All exited `0`; 19/19 pages compiled |
| Local `docker-backend` CI commands | **PASS** | Image built, non-root + no `.env` + `/health/live` verified |
| Secret scan (CI, Dockerfile, `.env.example`, Redis files, docs) | **PASS** | 0 matches for `sb_secret_`, `sb_publishable_`, JWTs, project refs, or credentialed Redis URLs |
| Live GitHub Actions execution | **NOT VERIFIED** | `.github/workflows/ci.yml` is uncommitted locally; `github.com/Karthi786/t2-bookings/actions` has no workflows or runs yet |
| GitHub branch protection on `main` | **PENDING** | Observed: 0 classic branch protection rules and 0 rulesets on `main` |
| Render runtime (Docker vs Node) | **PENDING** | Observed: currently **`Node`** runtime (Free plan, Virginia, port `10000`) |
| Render Auto-Deploy (`After CI Checks Pass`) | **PENDING** | Observed: currently **`On Commit`** (change in Render Dashboard after pushing CI workflow) |
| Render Health Check Path (`/health/live`) | **PENDING** | Observed: currently **empty / not configured** |

*(Note: Python `yaml` module was not installed locally, so YAML syntax was verified by strict manual inspection rather than `yaml.safe_load`; live GitHub Actions parsing will verify it upon first push.)*

---

## 2. Actual Commands Executed & Results

1. **Docker version & engine check:**
   ```powershell
   docker --version
   docker info --format 'ServerVersion={{.ServerVersion}} OS={{.OperatingSystem}} Arch={{.Architecture}}'
   ```
   Result: `Docker version 29.10.2, build 57d3ebd`, `ServerVersion=29.10.2 OS=Docker Desktop Arch=x86_64`.

2. **Docker build:**
   ```powershell
   docker build -t t2-adventures-api:local "d:\Documents\t2adventures booking site\t2-bookings\backend"
   ```
   Result: Exit `0` (3m 14s). Image metadata: `User=appuser`, `ExposedPorts=map[4000/tcp:{}]`, `SizeBytes=477660056`.

3. **Container runtime, security & health verification:**
   - Started temporary container `t2-api-verify` with dummy env vars (`NODE_ENV=production`, `PORT=4000`, `ALLOWED_ORIGINS=http://localhost:3000`, dummy Supabase placeholders).
   - `docker exec t2-api-verify id` → `uid=100(appuser) gid=101(appgroup)`
   - `/app` check → `NO_DOTENV_CONFIRMED`, `NO_SRC_CONFIRMED`, `assets/t2-logo.png` present.
   - `GET /health/live` → `{"status":"ok"}`
   - `GET /health` → `{"status":"ok","service":"t2-adventures-api"}`
   - `GET /health/ready` → `503` (safe failure with dummy Supabase URL)
   - `GET /api/dashboard/summary` (no auth) → `401`
   - `docker stop -t 10 t2-api-verify` → logged `server_shutdown_started` with `signal: "SIGTERM"` and exited cleanly.

4. **Regression suite:**
   ```powershell
   npm --prefix "t2-bookings/backend" run typecheck
   npm --prefix "t2-bookings/backend" run build
   npm --prefix "t2-bookings/backend" test
   npm --prefix "t2-bookings/frontend" run typecheck
   npm --prefix "t2-bookings/frontend" run build
   ```
   Result: Exit `0` across all 5 commands (**29/29 backend tests passed**, **19/19 frontend pages compiled**).

5. **Secret scan:**
   `Select-String` across `.github/workflows/ci.yml`, `render.yaml`, `backend/Dockerfile`, `backend/.dockerignore`, `.env.example` files, `redis.ts`, `cache.ts`, `rateLimitStore.ts`, and `docs/*.md` → Exit `0`, **0 matches**.

---

## 3. Observed Live State (Read-Only Dashboard Inspection)

- **Render Web Service (`t2-bookings`, `srv-dckkfbss728c73bmrjv0`):**
  - Live at `https://t2-bookings.onrender.com`, running commit `45aaa25` (`fix vercel font build`), Runtime: `Node`, Region: `Virginia`, Auto-Deploy: `On Commit`, Health Check Path: empty.
  - Last-hour logs show clean `server_started` on port `10000`, no errors, no `redis_ready` (expected because Redis code is not pushed yet).
- **Render Key Value (`t2-adventures-cache-prod`, `red-dcnt9okipgvc73dl674g`):**
  - Status: `Available`, Version: `Valkey 8.1.13`, Region: `Virginia`, Plan: `Free`, Persistence: `Off`.
- **GitHub (`Karthi786/t2-bookings`):**
  - No Actions workflows or runs exist yet.
  - No branch protection rules or rulesets exist on `main`.

---

## 4. Exact Manual Steps Remaining for You

1. **Commit and push** your local changes to GitHub (triggers the first GitHub Actions CI run and deploys Redis/health/Docker code):
   ```powershell
   cd "d:\Documents\t2adventures booking site\t2-bookings"
   git add .
   git commit -m "complete enquiry, analytics, security, docker, ci/cd, sentry, and redis upgrades"
   git push origin main
   ```
   *(Optional: if you no longer use the duplicate `karthi4518` push URL, remove it first with `git remote set-url --delete --push origin https://github.com/karthi4518/t2-bookings.git`.)*

2. **Run pending Supabase SQL migrations** (if not yet applied) in Supabase Dashboard → **SQL Editor**, in exact order:
   `0004_enquiries.sql` → `0005_enquiry_batches.sql` → `0006_performance_indexes.sql` → `0007_enquiry_four_statuses.sql` → `0008_security_hardening.sql`.

3. **Verify GitHub Actions & enable branch protection on `main`:**
   - Open `https://github.com/Karthi786/t2-bookings/actions` after pushing and confirm `backend`, `frontend`, and `docker-backend` all turn green.
   - Go to **Settings → Branches → Add branch protection rule** for `main`:
     - Require pull request before merging
     - Require status checks to pass: `backend`, `frontend`, `docker-backend`
   - *(Optional)* Create `develop` branch: `git checkout -b develop; git push -u origin develop`.

4. **Update Render Web Service (`t2-bookings`) Settings:**
   - **Render Dashboard → `t2-bookings` → Settings**:
     - **Build & Deploy → Auto-Deploy**: change from `On Commit` to **`After CI Checks Pass`**.
     - **Health Check Path**: set to **`/health/live`**.
     - *(Optional Docker switch)*: switch Runtime to **Docker** (or keep creating/migrating via `backend/Dockerfile`, `Root Directory: backend`, `Dockerfile Path: ./Dockerfile`). Note that the current Render `Node` runtime also runs `dist/server.js` cleanly with `REDIS_URL` once pushed.
   - After deploy completes, open **Logs** and verify **`{"level":"info","event":"redis_ready"}`** appears (and zero `redis_error` entries).
   - Verify `https://t2-bookings.onrender.com/health/live` returns `{"status":"ok"}` and `/health/ready` returns `{"status":"ready"}`.

5. **Docker Desktop update (low priority):** Update Docker Desktop when convenient — `29.10.2` already builds and runs the backend container without issue.
