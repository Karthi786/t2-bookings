# Sentry Error Monitoring Setup Guide

Two separate Sentry projects are wired in code (disabled cleanly until DSN environment variables are supplied):
1. **`T2 Adventures Web`** — Next.js frontend (`frontend/sentry.*.config.ts`, `frontend/src/app/global-error.tsx`).
2. **`T2 Adventures API`** — Express backend (`backend/src/lib/sentry.ts`).

## 1. Create the Two Sentry Projects
1. Sign in to [sentry.io](https://sentry.io) (free Developer tier is supported).
2. Create Project 1: Platform **Next.js**, Name **`T2 Adventures Web`**. Copy its **DSN**.
3. Create Project 2: Platform **Node.js (Express)**, Name **`T2 Adventures API`**. Copy its **DSN**.

## 2. Configure Environment Variables

### Vercel (`frontend/`)
- `NEXT_PUBLIC_SENTRY_DSN` = DSN from **T2 Adventures Web**
- `NEXT_PUBLIC_SENTRY_ENVIRONMENT` = `production` (or `preview` for Preview)
- `NEXT_PUBLIC_SENTRY_RELEASE` = optional release tag (e.g. commit SHA)
- `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` = `0.1`
- *(Optional private source map upload — NEVER prefix with `NEXT_PUBLIC_`)*:
  - `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`
  - Public browser source maps stay disabled (`productionBrowserSourceMaps: false`), and uploaded source maps are deleted after upload (`deleteSourcemapsAfterUpload: true`).

### Render (`backend/`)
- `SENTRY_DSN` = DSN from **T2 Adventures API**
- `SENTRY_ENVIRONMENT` = `production`
- `SENTRY_RELEASE` = optional release tag
- `SENTRY_TRACES_SAMPLE_RATE` = `0.1`

## 3. Sensitive-Data Scrubbing
Both `backend/src/lib/sentry.ts` and `frontend/src/lib/sentryScrub.ts` enforce `sendDefaultPii: false` and scrub events/breadcrumbs before transmission:
- Strips cookies and sensitive headers (`authorization`, `cookie`, `apikey`, `x-api-key`).
- Redacts fields matching `password`, `token`, `secret`, `service_role`, `phone`, `mobile`, `whatsapp`, `email`, `gstin`, `transaction_reference`, `card`, `upi`, `bank`.
- Masks Bearer tokens, email addresses, and phone-number patterns inside error messages and exception values.
- Sends only `user.id` (never email or full name).

## 4. Verify Error Reporting
After adding DSNs and redeploying:
1. Trigger a controlled test exception in a staging/preview environment (never on customer records).
2. Confirm the event arrives in the matching Sentry project.
3. Inspect the event payload in Sentry to verify no passwords, tokens, phone numbers, emails, or payment references appear.
