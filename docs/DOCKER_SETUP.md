# Docker Backend Setup Guide (`backend/`)

Only the Express backend (`backend/`) is containerized for Render. The Next.js frontend stays on Vercel (native Git integration).

## 1. Prerequisites
- **Docker Desktop** (Windows/macOS) or **Docker Engine** (Linux) with Docker daemon running.
- Check installation:
  ```powershell
  docker --version
  docker info
  ```

## 2. Build the Production Image
From the repository root (`d:\Documents\t2adventures booking site\t2-bookings`):
```powershell
docker build -t t2-adventures-api:local ./backend
```

What `backend/Dockerfile` does:
- Multi-stage build on `node:22-alpine` (LTS).
- Compiles TypeScript with `npm ci` + `npm run build`.
- Final runtime stage installs **only production dependencies** (`npm ci --omit=dev`).
- Copies only `node_modules/`, `dist/`, `package.json`, and `assets/` (for `t2-logo.png` in PDFs).
- Excludes `.env`, source files, tests, and logs via `backend/.dockerignore`.
- Runs as non-root user `appuser`.
- Includes `HEALTHCHECK` calling `GET http://127.0.0.1:4000/health/live`.

## 3. Run Locally
Use dummy or local-dev environment variables (never hardcode production secrets):
```powershell
docker run --rm --name t2-api-local -p 4000:4000 `
  -e NODE_ENV=production `
  -e PORT=4000 `
  -e ALLOWED_ORIGINS=http://localhost:3000 `
  -e SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co `
  -e SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY `
  -e SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY `
  t2-adventures-api:local
```

Or pass an env file outside source control:
```powershell
docker run --rm --name t2-api-local -p 4000:4000 --env-file ./backend/.env t2-adventures-api:local
```

## 4. Verify Container Security & Health
```powershell
# Liveness probe (should return {"status":"ok"})
Invoke-RestMethod http://localhost:4000/health/live

# Readiness probe (200 {"status":"ready"} if Supabase reachable, 503 otherwise)
Invoke-RestMethod http://localhost:4000/health/ready

# Verify non-root user & no .env copied inside image
docker exec t2-api-local id
docker exec t2-api-local sh -c "ls -la /app && test ! -f /app/.env"
```

## 5. Graceful Shutdown
`backend/src/server.ts` handles `SIGTERM` and `SIGINT`: stops accepting new HTTP connections, closes the Redis/Valkey connection, flushes Sentry events (up to 2s), and exits cleanly within 10s.

## 6. Troubleshooting
- **`open //./pipe/dockerDesktopLinuxEngine`**: Start Docker Desktop and wait until status shows *Engine running*.
- **`Invalid server environment configuration`**: Verify `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are passed via `-e` or `--env-file`.
- **PDF missing logo**: Confirm `backend/assets/t2-logo.png` exists in the build context.
