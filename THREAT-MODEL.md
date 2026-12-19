# Threat model: T2 Adventures OMS
<!-- threat-model-format: 1 -->

## System
T2 Adventures OMS is an internal business web application for managing travel packages, pricing categories, departure dates, customer registrations, bookings, payments, GST tracking, WhatsApp confirmation drafts, PDF payment receipts, and business analytics.
It runs as a Next.js + TypeScript frontend (`apps/web`, deployed on Vercel) communicating over HTTPS with a Node.js + Express + TypeScript backend API (`apps/api`, deployed on Render), backed by Supabase PostgreSQL and Supabase Auth (email + password only, confirmations disabled).
Tests, scripts, and `supabase/seed` examples do not ship in production.

## Principals
- P1 Unauthenticated internet caller: Anyone able to reach the frontend or API over HTTPS. Controls: HTTP requests, login/registration bodies, headers, query strings. Trusted for: nothing (may only check health, registration toggle, sign in, or register when enabled).
- P2 Team Member (`team`): Authenticated employee assigned the default role. Controls: Package/category/departure, customer, booking, payment entry, analytics filter, export, receipt, and WhatsApp log requests. Trusted for: authorized day-to-day booking operations, not destructive overrides, user/role administration, or system settings.
- P3 Manager (`manager`): Authenticated employee with elevated operational authority. Controls: P2 inputs plus package deactivation, payment void/adjustment, GST management, audit log reading, and full exports. Trusted for: business operations, not owner/manager role management or global registration toggle.
- P4 Owner (`owner` - Karthik): Highest-privileged authenticated principal assigned during initial DB setup. Controls: all operations including `registration_enabled` toggle and employee role/activation management. Trusted for: full system administration.

## Assets
- A1 Customer PII & booking records: Customer names, mobile/WhatsApp numbers, emails, notes, booking values, travel dates.
- A2 Financial ledger integrity: Payment records, balances, GST records, void/adjustment history, and generated PDF payment receipts.
- A3 Identity & privilege boundaries: Supabase Auth sessions, `profiles.role`, `app_settings.registration_enabled`, and `SUPABASE_SERVICE_ROLE_KEY`.
- A4 Audit trail integrity: Append-only `audit_logs` and `communication_logs`.

## Wanted
- W1 Privilege escalation via registration or profile updates (`team` becoming `manager`/`owner`, or registering when disabled). Where: S1, S2. Why: grants unauthorized control over financial records, settings, and users.
- W2 Bypass of role authorization or JWT verification on API routes or Supabase RLS. Where: S1, S2, S3, S4. Why: exposes customer PII or allows unauthorized financial mutations.
- W3 Financial tampering: overpayment bypass, negative/NaN amounts, silently overwriting/deleting payments, or stale package edits mutating historical booking prices. Where: S3, S4. Why: corrupts revenue, balance, and GST accounting.
- W4 Filter/SQL/PostgREST injection, sort-column injection, or CSV/Excel formula injection in exports. Where: S3, S4. Why: compromises database queries or executes formulas on employee workstations.
- W5 XSS, open/unsafe WhatsApp redirects, credential/service-key exposure in frontend bundles or logs. Where: S1, S5. Why: steals authenticated sessions or leaks Supabase privileged credentials.

## Not wanted
- N1 Missing forgot-password, reset-password, OTP, email confirmation, or OAuth flows.
  Reason: Explicitly excluded by product specification (dummy email-style employee login IDs only). Source: Product specification section 1.
- N2 Self-denial of service by an authenticated Owner intentionally disabling registration or deactivating non-owner accounts.
  Reason: Intended owner administrative capability. Source: Product specification section 1.3.

## Validation
- V1 A finding names the concrete lower-trust principal, HTTP route or UI flow, missing/broken control (with file and symbol), and observed/source-traced impact.
- V2 Verify backend builds and unit/security checks run offline (`apps/api` and `apps/web` TypeScript typecheck, build, and automated tests).

## Surfaces
### S1 Authentication & Session API
- paths: `apps/api/src/routes/auth.ts`, `apps/api/src/middleware/auth.ts`, `apps/api/src/lib/supabase.ts`
- reached by: P1, P2, P3, P4
- input: credentials, employee name, Bearer JWT
- invariants:
  - I1 Every protected route verifies the Bearer JWT via `supabase.auth.getUser(token)` and loads canonical `role` and `is_active` from `profiles`. Enforced: `apps/api/src/middleware/auth.ts` `requireAuth`.
  - I2 Public registration checks `app_settings.registration_enabled` server-side and forces `role = 'team'`. Enforced: `apps/api/src/routes/auth.ts` `registerHandler` and DB trigger `handle_new_user`.
- sinks: Supabase Auth API, `profiles` table, auth logs.

### S2 Admin & Team Access API
- paths: `apps/api/src/routes/admin.ts`, `apps/api/src/routes/audit.ts`
- reached by: P2, P3, P4
- input: role updates, active toggles, registration setting, audit filters
- invariants:
  - I3 Only `owner` may toggle `registration_enabled` or modify user roles/activation. Enforced: `apps/api/src/middleware/auth.ts` `requireRole('owner')`.
  - I4 Audit logs are append-only; no HTTP endpoint allows update or delete. Enforced: `apps/api/src/routes/audit.ts`.
- sinks: `app_settings`, `profiles`, `audit_logs`.

### S3 Core Package, Customer & Booking API
- paths: `apps/api/src/routes/packages.ts`, `apps/api/src/routes/customers.ts`, `apps/api/src/routes/bookings.ts`, `apps/api/src/routes/dashboard.ts`
- reached by: P2, P3, P4
- input: package/category/departure payloads, customer/booking data, search/sort/filter params
- invariants:
  - I5 All mutation bodies use strict Zod schemas with explicit field allowlists; sort fields map through fixed allowlists. Enforced: `apps/api/src/validators/**`.
  - I6 Bookings snapshot package/category/departure details at creation; editing packages never modifies existing bookings. Enforced: `apps/api/src/routes/bookings.ts`.
  - I7 Search strings sanitize PostgREST filter characters before `.or()` / `ilike`. Enforced: `apps/api/src/lib/sanitize.ts` `escapePostgrestSearch`.
- sinks: `packages`, `package_categories`, `package_departures`, `customers`, `bookings`.

### S4 Payments, GST, Receipts, WhatsApp & Exports API
- paths: `apps/api/src/routes/payments.ts`, `apps/api/src/routes/gst.ts`, `apps/api/src/routes/communications.ts`, `apps/api/src/routes/receipts.ts`, `apps/api/src/routes/exports.ts`
- reached by: P2, P3, P4
- input: payment amounts, GST fields, WhatsApp confirmation requests, export filter params
- invariants:
  - I8 Payments cannot be silently updated or deleted; overpayments are rejected unless authorized refund/adjustment by `manager`/`owner`. Enforced: `apps/api/src/routes/payments.ts`.
  - I9 CSV/XLSX exports neutralize formula injection on every cell; PDFs are built programmatically with `pdfkit` (no HTML rendering). Enforced: `apps/api/src/lib/exportUtils.ts`.
- sinks: `payments`, `gst_records`, `gst_transactions`, `receipts`, `communication_logs`, HTTP file downloads.

### S5 Next.js Frontend Application
- paths: `apps/web/src/**`
- reached by: P1, P2, P3, P4
- input: user form entries, URL query params, API JSON responses
- invariants:
  - I10 No `SUPABASE_SERVICE_ROLE_KEY` or server secret is referenced in client code; only public API base URL. Enforced: `apps/web/src/lib/env.ts`.
  - I11 External WhatsApp links strictly enforce `https://wa.me/<digits>` with encoded query text and `noopener,noreferrer`. Enforced: `apps/web/src/lib/whatsapp.ts`.
- sinks: DOM rendering, browser storage, external links.

## Global invariants
- G1 CORS allows only exact origins in `ALLOWED_ORIGINS`. Enforced: `apps/api/src/app.ts`.
- G2 All API responses set `Cache-Control: no-store` and Helmet security headers. Enforced: `apps/api/src/app.ts`.
- G3 RLS is enabled on all application tables in PostgreSQL. Enforced: `supabase/migrations/*.sql`.
