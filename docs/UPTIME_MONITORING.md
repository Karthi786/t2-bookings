# Uptime Monitoring & Better Stack Setup Guide

## 1. Health Endpoints Implemented (`backend/src/app.ts`)
| Endpoint | Purpose | Success | Failure |
|---|---|---|---|
| `GET /health` | Backwards-compatible health check | `200 {"status":"ok","service":"t2-adventures-api"}` | — |
| `GET /health/live` | Process liveness probe (exempt from rate limit) | `200 {"status":"ok"}` | No response / 5xx |
| `GET /health/ready` | Readiness probe (lightweight 3s Supabase query on `app_settings`) | `200 {"status":"ready"}` | `503 {"status":"not_ready"}` |

Neither endpoint exposes credentials, database URLs, error messages, or internal versions. Redis unavailability does not fail readiness because PostgreSQL is the source of truth and Redis falls back gracefully.

## 2. Better Stack Monitors (Manual External Setup)
Status: **Pending manual creation in Better Stack** (not yet active until you create them in your Better Stack account).

Sign in to [betterstack.com](https://betterstack.com) → **Uptime → Monitors → Create monitor** and create these 3 HTTP monitors:

1. **T2 Adventures Frontend**
   - URL: `https://t2-bookings-rho.vercel.app` (or your custom domain)
   - Method: `GET` | Expected status: `200`
   - Check frequency: `3 minutes` | Timeout: `15s`
2. **T2 Adventures API Liveness**
   - URL: `https://YOUR-RENDER-BACKEND.onrender.com/health/live`
   - Method: `GET` | Expected status: `200`
   - Check frequency: `3 minutes` | Timeout: `30s` *(note: Render free tier spins down after inactivity and takes ~50s to wake)*
3. **T2 Adventures API Readiness**
   - URL: `https://YOUR-RENDER-BACKEND.onrender.com/health/ready`
   - Method: `GET` | Expected status: `200`
   - Check frequency: `5 minutes` | Timeout: `30s`

## 3. Alert & Notification Configuration
1. Go to **Better Stack → Integrations / On-call**.
2. Add your operations **email address** (and optional SMS/Slack/webhook).
3. On each monitor, enable:
   - **Failure alert**: notify after `2` consecutive failed checks (avoids false positives on transient Render cold starts).
   - **Recovery notification**: enabled so you know immediately when service is restored.
4. Use **Send test alert** in Better Stack to verify email delivery.
