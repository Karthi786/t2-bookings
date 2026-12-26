# GitHub Actions CI/CD Setup Guide

## 1. Branch Strategy
- **`main`**: Production (protected; deploys to Vercel Production and Render Production after CI passes).
- **`develop`**: Integration/development branch.
- **`feature/*`**: Short-lived feature branches (trigger Vercel Preview Deployments and CI checks).

Create `develop` locally if it does not exist yet:
```powershell
git checkout -b develop
git push -u origin develop
```

## 2. CI Workflow (`.github/workflows/ci.yml`)
- Runs on `pull_request` (`main`, `develop`) and `push` (`main`, `develop`, `feature/**`).
- Least-privilege permissions: `permissions: contents: read`.
- Concurrency group cancels outdated runs on the same branch/PR (`cancel-in-progress: true`).
- Uses frozen lockfiles (`npm ci`) and **no production secrets** (safe for PRs).

Jobs:
1. **`backend`**: `npm ci`, `npm run typecheck`, `npm run build`, `npm test`, `npm audit --omit=dev --audit-level=critical`.
2. **`frontend`**: `npm ci`, `npm run typecheck`, `npm run build`, `npm audit --omit=dev --audit-level=critical`.
3. **`docker-backend`**: builds `./backend/Dockerfile`, verifies non-root user & no `.env` files in image, starts container with dummy env vars, and asserts `GET /health/live` returns `{"status":"ok"}`.

## 3. GitHub Branch Protection (Configure in GitHub UI)
Go to **GitHub → Settings → Branches → Add branch protection rule** for **`main`**:
- Require a pull request before merging.
- Require status checks to pass before merging:
  - `backend`
  - `frontend`
  - `docker-backend`
- Require branches to be up to date before merging.
- Do not allow bypassing the above settings for standard contributors.

## 4. Vercel Deployment Configuration
- Repository: `Karthi786/t2-bookings`
- **Root Directory**: `frontend`
- **Framework Preset**: `Next.js`
- **Production Branch**: `main`
- **Preview Deployments**: enabled for `develop` and `feature/*` branches.
- Native Git integration handles deployments; no duplicate GitHub deploy workflow is added.

## 5. Render Docker Deployment Configuration
Reference blueprint: `render.yaml` at repo root.
In Render Dashboard → **Your API Service → Settings**:
- **Runtime**: `Docker`
- **Branch**: `main`
- **Root Directory**: `backend`
- **Dockerfile Path**: `./Dockerfile`
- **Docker Build Context Directory**: `.`
- **Health Check Path**: `/health/live`
- **Auto-Deploy**: **`After CI Checks Pass`** (prevents deploying untested commits).

## 6. Handling CI Failures
1. Open the failed job in **GitHub → Actions**.
2. Fix the issue on your feature branch and push again — CI cancels stale runs and re-validates automatically.
3. For critical `npm audit` findings, evaluate compatibility before bumping major dependency versions.
