# T2 Adventures OMS — Full Security Audit Report

**Audit Date:** 2026-12-26  
**Scope:** Complete repository (`backend/`, `frontend/`, `supabase/migrations/`, dependencies, deployment posture)  
**Methodology:** Defensive source-first audit aligned with the installed `security-audit` skill (`ATTACK-CLASSES.md`, `VALIDATION-AND-REPORTING.md`, repository `THREAT-MODEL.md`), offline verification (TypeScript typechecks, production builds, unit/security tests), and `npm audit --omit=dev`. No destructive testing was run against live/production services or customer data.  
**Important Note:** This report documents source-visible findings and offline checks only. Deployed provider settings (Supabase Auth dashboard toggles, Render/Vercel env vars, Cloudflare WAF rules, backups) cannot be verified from source and are explicitly flagged for owner verification.

---

## 1. Executive Summary

| Severity | Found | Fixed & Retested | Open / Owner Verification |
|---|---:|---:|---:|
| **CRITICAL** | 0 | 0 | 0 |
| **HIGH** | 4 (2 code/DB + 2 dependency advisories*) | 2 | 2 (*major upgrades / reachability*) |
| **MEDIUM** | 6 | 2 | 4 |
| **LOW** | 3 | 1 | 2 |
| **INFORMATIONAL** | 4 | 0 | 4 |

\* Dependency advisories are listed separately in Section 8 with actual reachability analysis (`exceljs`/`unzipper` and `postcss` build-time paths vs. `zod` v3->v4).

**Overall Posture:** **Ready after required deployment steps & migrations.** All confirmed Critical/High source-code vulnerabilities discovered during this audit (unauthorized destructive deletes by `team` role and direct Supabase Auth signup approval bypass) have been remediated in source and migration SQL, and all backend/frontend builds and tests (24/24) pass. Remaining Medium/Low items and production configuration checks are documented below.

---

## 2. Authentication Audit

- **JWT Verification (`backend/src/middleware/auth.ts`):** Every protected backend router calls `requireAuth`, which extracts the `Bearer` token and verifies it server-side via `supabase.auth.getUser(token)` (never bare JWT decoding), then loads canonical `role` and `is_active` from PostgreSQL `profiles`. Inactive or deleted accounts receive `403`.
- **Login & Registration (`backend/src/routes/auth.ts`):**
  - Uses Supabase Auth email + password only (`email_confirm: true`), matching `THREAT-MODEL.md` exclusion `N1`.
  - Uniform error messages (`Invalid login ID or password.`) prevent account enumeration on login.
  - Registration checks `app_settings.registration_enabled` fail-closed server-side, forces `role: 'team'` and `is_active: false` (pending Owner approval), and uses strict Zod schemas (`registerSchema`, `loginSchema`, `refreshSchema`) rejecting unknown fields such as `role`.
  - **Fixed (`T2-SEC-002`, HIGH):** Previously, PostgreSQL trigger `handle_new_user()` in `supabase/migrations/0001_phase1_core.sql` inserted `is_active = TRUE`, allowing a direct Supabase Auth signup (bypassing Express) to activate an employee without Owner approval. Remediated in `supabase/migrations/0008_security_hardening.sql`.
- **Admin Login (`POST /api/auth/admin-login`):** Enforces `profile.role === 'owner'` and `is_active === true` server-side and logs `ADMIN_LOGIN` to `audit_logs`.
- **Session Persistence (`frontend/src/lib/api.ts`, `frontend/src/components/AuthProvider.tsx`):**
  - Uses Supabase refresh token rotation via `POST /api/auth/refresh` (single-flight retry on `401`) with a 15-day client-side hard deadline (`SESSION_MAX_AGE_MS`).
  - `/api/auth/refresh` now re-checks `profiles.is_active` in PostgreSQL so blocked employees cannot refresh tokens.
  - Added `authLimiter` on `/api/auth/refresh` (`T2-SEC-005`).
  - Trade-off documented (`T2-SEC-006`, MEDIUM): tokens reside in `localStorage` to support cross-origin Vercel→Render persistence without `HttpOnly; SameSite=None` cookies.
  - Admin portal (`/t2-admin`) intentionally keeps its access token in `sessionStorage`.

---

## 3. Authorization Audit

- **Role Matrix (`owner` / `manager` / `team`):**
  - **Owner-only:** `PATCH /api/admin/settings`, `PATCH /api/admin/employees/:id`, `DELETE /api/admin/employees/:id`, `POST /api/admin/clear-data`, `POST /api/auth/admin-login`. Verified protected by `requireRole('owner')`.
  - **Owner & Manager:** `GET /api/admin/employees`, `GET /api/audit`, `POST /api/payments/:id/void`, `PUT /api/gst/booking/:bookingId`, `POST /api/gst/booking/:bookingId/payments`, `DELETE /api/enquiries/:id`, package deactivation, refunds/adjustments.
  - **Fixed (`T2-SEC-001`, HIGH):** `DELETE /api/customers/:id`, `DELETE /api/packages/:id`, `DELETE /api/packages/:id/categories/:categoryId`, and `DELETE /api/packages/:id/departures/:departureId` previously lacked `requireRole('owner', 'manager')`, allowing `team` members to permanently delete customers, packages, bookings, payments, GST rows, receipts, and communication logs via the Express service-role client (bypassing RLS). Added `requireRole('owner', 'manager')` on all 4 backend endpoints and matched UI visibility in `frontend/src/app/customers/[id]/page.tsx` and `frontend/src/app/packages/[id]/page.tsx`.
  - **Enquiries (`backend/src/routes/enquiries.ts`):** `team` members are scoped to their own `assigned_employee_id` for read, update, note addition, and conversion; `owner`/`manager` can view all, reassign, and delete. Duplicate check masks other employees' enquiry details (`id: null`, `canOpen: false`) for `team` callers.

---

## 4. Database Audit

- **Row Level Security (RLS):** Enabled on all tables across `0001_phase1_core.sql`, `0002_phase2_financials.sql`, and `0004_enquiries.sql` (`app_settings`, `profiles`, `packages`, `package_categories`, `package_departures`, `customers`, `bookings`, `payments`, `audit_logs`, `gst_records`, `gst_transactions`, `receipts`, `communication_logs`, `enquiries`, `enquiry_activities`).
- **SQL / PostgREST Injection:** All queries use Supabase parameterized query builders. Dynamic `.or()` / `ilike` search terms pass through `escapePostgrestSearch()` (strips `\`, `(`, `)`, `,`, `.`, `"`, `*`, `'`, `:`, `;`, `%`, `_`, and control chars). Sort columns map through fixed allowlists (`ALLOWED_SORT_COLUMNS`). Route IDs pass strict UUID regex validation (`parseUuidParam`).
- **Triggers & Immutability:**
  - `audit_logs` is strictly append-only (`prevent_audit_mutation`).
  - `enquiry_activities` is append-only (`prevent_enquiry_activity_mutation`), permitting cascade delete only when the parent enquiry row is already deleted.
  - `payments` blocks silent mutation or un-voiding (`protect_payment_ledger`).
  - `enquiries` enforces 4 allowed statuses via `0007_enquiry_four_statuses.sql` (no default value; `'new'` migrated to `'follow_up'`).
  - `0008_security_hardening.sql` enforces `is_active = FALSE` on self-registered profiles.
- **Indexes:** Performance indexes added in `0006_performance_indexes.sql` for package/departure/destination/status/payment/WhatsApp queries.

---

## 5. API Security Audit

- **Headers & CORS (`backend/src/app.ts`):**
  - `x-powered-by` disabled; Helmet configured with CSP (`default-src 'none'; frame-ancestors 'none'`), HSTS (`maxAge: 31536000; includeSubDomains`), and `Referrer-Policy: no-referrer`.
  - Exact-match CORS allowlist (`ALLOWED_ORIGINS`) with `credentials: false`.
  - `Cache-Control: no-store` and correlation `X-Request-Id` set on every response.
  - JSON body size capped at `1mb`; 25s request timeout (`504 REQUEST_TIMEOUT`).
- **Rate Limiting (`backend/src/app.ts`, `backend/src/lib/rateLimitStore.ts`):**
  - Hybrid store supporting Upstash Redis REST (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) for shared multi-instance rate limiting, with bounded per-process in-memory fallback.
  - `authLimiter` (30 / 15m) on `/api/auth/login`, `/api/auth/admin-login`, `/api/auth/register`, and `/api/auth/refresh`.
  - `searchLimiter` (60 / min) on `/api/dashboard/analytics` and `/api/enquiries`.
  - `exportLimiter` (25 / 15m) on `/api/exports`.
  - Global `apiLimiter` across all `/api/*` routers using user ID + IP key generation.
- **Error Handling (`backend/src/lib/errors.ts`, `backend/src/routes/admin.ts`):**
  - Centralized handler hides stack traces and internal error details.
  - **Fixed (`T2-SEC-003`, MEDIUM):** `POST /api/admin/clear-data` previously interpolated raw `error.message` into the HTTP 500 JSON response; sanitized to log only `errorCode` internally and return a generic error message.
- **CSRF:** Backend API uses `Authorization: Bearer` tokens (no auth cookies), so classic cookie-based CSRF does not apply to current API routes.

---

## 6. Frontend Security Audit

- **XSS & Unsafe Rendering:** Static scan across `frontend/src/` confirmed **0** occurrences of `dangerouslySetInnerHTML`, `innerHTML`, `eval(`, or `SERVICE_ROLE`. React escapes all rendered strings (including notes, customer names, and enquiry descriptions).
- **External Links:** WhatsApp links are constructed server-side via `buildSafeWhatsAppUrl()` (`https://wa.me/<digits>` only) and validated client-side with `isSafeWhatsAppUrl()`.
- **Secrets:** `frontend/src/lib/env.ts` exposes only `NEXT_PUBLIC_API_URL`. No Supabase service-role key or database password appears in frontend code.
- **Security Headers (`frontend/next.config.mjs`):** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Strict-Transport-Security` (added in this audit). A strict Next.js `Content-Security-Policy` remains documented as a Medium hardening item (`T2-SEC-008`) because Next.js inline hydration scripts require nonce-based middleware CSP to avoid breaking rendering.

---

## 7. Business Logic Audit

- **Booking & Pricing Integrity:** Historical snapshots (`package_name_snapshot`, `category_name_snapshot`, `list_price_snapshot`, `travel_start_snapshot`, `travel_end_snapshot`) ensure editing packages never mutates existing bookings. Multi-category quantities enforce pax bounds server-side (`PAX_EXCEEDED`). Integer-paise math prevents IEEE-754 drift.
- **Payments & GST (`T2-SEC-004`, MEDIUM):** Check-then-act validation in `POST /api/payments` and `POST /api/gst/booking/:bookingId/payments` prevents normal overpayment and refunds exceeding received amounts, and blocks `team` from issuing refunds/adjustments. However, two concurrent requests on the same booking could both pass the balance check simultaneously before inserting (non-atomic race). Recommend wrapping payment/GST insertion in a PostgreSQL RPC function using `SELECT ... FOR UPDATE` on the booking row.
- **Enquiry Integrity:** Strictly 4 statuses (`follow_up`, `interested`, `converted`, `lost`), mandatory on creation and edit (no silent default), terminal states automatically stop follow-up reminders, ownership spoofing blocked on creation, and conversion uses conditional `.neq('status', 'converted')` update to prevent double conversion.
- **Admin Clear Data (`T2-SEC-009`, LOW):** `CLEARABLE_TABLES` in `backend/src/routes/admin.ts` deletes operational tables in FK order while preserving `profiles`, `auth.users`, `app_settings`, and `audit_logs`. It does not currently include `enquiries` (intentional safety gap to note if Owner expects "clear all" to also remove enquiries).

---

## 8. Dependency Audit (`npm audit --omit=dev`)

| Package | Location | Severity | Advisory | Reachability & Recommendation |
|---|---|---|---|---|
| `zod <4.6.6` | `backend`, `frontend` | HIGH | `GHSA-mrhx-c7xc-m3w5` (memory exhaustion on oversized collections) | Partially mitigated by `express.json({ limit: '1mb' })` and explicit `.max(...)` bounds on arrays/strings. Evaluate planned upgrade to Zod v4 (breaking major). |
| `unzipper <=0.12.4` (via `exceljs`) | `backend` | HIGH | `GHSA-2756-j7rr-9464` (Zip Slip arbitrary file write) | **Not reachable in current code:** `exportUtils.ts` only *creates* XLSX buffers (`new ExcelJS.Workbook()`), never parses/extracts untrusted ZIP/XLSX uploads. Keep uploads disabled or replace Excel library during maintenance. |
| `uuid <11.1.1` (via `exceljs`) | `backend` | MODERATE | `GHSA-w5hq-g745-h8pq` (buffer bounds check in v3/v5/v6) | Low runtime impact (transitive ExcelJS dependency only). |
| `postcss <=8.5.22` (via `next@15.5.31`) | `frontend` | HIGH | 4 PostCSS advisories (`sourceMappingURL` / stringify) | Build-time only against trusted repository CSS (no untrusted user CSS processed). Evaluate Next.js 16 upgrade on a separate branch. |

*(No automatic `--force` major upgrades were applied to preserve compatibility.)*

---

## 9. Performance and Code Quality

- **Dashboard initial load:** Optimized via `getDashboardOverview()` (aggregate columns + top 8 recent bookings, eliminating the previous 5,000-row multi-table join).
- **Analytics:** Progressive loading with server-side pagination (`25 | 50 | 100`), `departureId` pushed to PostgreSQL, debounced search (`350ms`) with `AbortController`, lazy-loaded `AnalyticsCharts` via `next/dynamic` (reduced `/analytics` route bundle from **149 kB → 8.41 kB**), and layout-matching neutral skeleton loaders.
- **Verification Status:**
  - `backend` `tsc --noEmit`: **PASS**
  - `backend` `npm run build`: **PASS**
  - `backend` `npm test`: **24/24 PASS**
  - `frontend` `tsc --noEmit`: **PASS**
  - `frontend` `next build`: **PASS** (19/19 pages compiled)
- **Code quality notes:** `analyticsService.ts` still computes post-query text search/payment-status filtering in JS (capped at 5,000 rows). For >5,000 bookings, migrate to a PostgreSQL RPC view or materialized summary table.

---

## 10. Detailed Findings

| ID | Severity | Vulnerability | Affected Location | Status |
|---|---|---|---|---|
| **T2-SEC-001** | **HIGH** | Missing `owner`/`manager` role guard on permanent delete endpoints (bypasses RLS via service role) | `backend/src/routes/customers.ts` (`DELETE /:id`), `backend/src/routes/packages.ts` (`DELETE /:id`, `DELETE /:id/categories/:categoryId`, `DELETE /:id/departures/:departureId`) | **Fixed & Retested** (added `requireRole('owner', 'manager')` + matched UI button guards) |
| **T2-SEC-002** | **HIGH** | Direct Supabase Auth signup trigger activates employee accounts (`is_active = TRUE`), bypassing Owner approval | `supabase/migrations/0001_phase1_core.sql` (`handle_new_user`, `protect_profile_role`) | **Fixed in SQL Migration** (`supabase/migrations/0008_security_hardening.sql` — must be run in Supabase) |
| **T2-SEC-003** | **MEDIUM** | Raw database `error.message` returned in HTTP 500 response | `backend/src/routes/admin.ts` (`POST /clear-data`) | **Fixed & Retested** (sanitized generic response + structured error code log) |
| **T2-SEC-004** | **MEDIUM** | Non-atomic check-then-act overpayment race under concurrent requests | `backend/src/routes/payments.ts` (`POST /`), `backend/src/routes/gst.ts` (`POST /booking/:bookingId/payments`) | **Open** — Recommend PostgreSQL RPC with `FOR UPDATE` row lock |
| **T2-SEC-005** | **MEDIUM** | `POST /api/auth/refresh` was not under strict `authLimiter` | `backend/src/app.ts` | **Fixed & Retested** (added `authLimiter`) |
| **T2-SEC-006** | **MEDIUM** | Access and refresh tokens stored in `localStorage` (accessible to JS on XSS) | `frontend/src/lib/api.ts` | **Open (Architectural Trade-off)** — Consider `HttpOnly; Secure; SameSite=None` cookie session migration on custom same-site domain |
| **T2-SEC-007** | **MEDIUM** | `zod` v3 (`GHSA-mrhx-c7xc-m3w5`) advisory | `backend/package.json`, `frontend/package.json` | **Open (Mitigated by 1MB limit & `.max()` bounds)** — Plan Zod v4 upgrade |
| **T2-SEC-008** | **MEDIUM** | Frontend lacks nonce-based `Content-Security-Policy` header | `frontend/next.config.mjs` | **Open** — Implement Next.js middleware nonce CSP |
| **T2-SEC-009** | **LOW** | `POST /api/admin/clear-data` does not clear `enquiries` / `enquiry_activities` | `backend/src/routes/admin.ts` (`CLEARABLE_TABLES`) | **Open (Owner decision)** — Confirm whether Enquiries should be preserved or cleared |
| **T2-SEC-010** | **LOW** | Team members can modify `finalAgreedAmount` or cancel bookings via `PATCH /api/bookings/:id` (audited, not role-blocked) | `backend/src/routes/bookings.ts` (`PATCH /:id`) | **Open (Policy decision)** — Restrict to `owner`/`manager` if required by business policy |
| **T2-SEC-011** | **LOW** | Missing HSTS header on Next.js frontend config | `frontend/next.config.mjs` | **Fixed & Verified** (added `Strict-Transport-Security`) |
| **T2-SEC-012** | **INFO** | Distributed Redis rate limiting requires env vars (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`); otherwise falls back to in-memory | `backend/src/lib/rateLimitStore.ts` | **Deployment Check** |
| **T2-SEC-013** | **INFO** | Supabase Auth dashboard settings (Disable direct signup if undesired, confirm email confirmations disabled, check User Sessions timeout) | Supabase Dashboard | **Deployment Check** |
| **T2-SEC-014** | **INFO** | Cloudflare WAF, DDoS rules, Bot Fight Mode, and API rate rules cannot be verified from source | Cloudflare Dashboard | **Deployment Check** |
| **T2-SEC-015** | **INFO** | Verify scheduled Supabase PostgreSQL automated backups and test restore procedure | Supabase Dashboard | **Deployment Check** |

---

## 11. Production Readiness Assessment

- **Authentication:** Ready (once `0008_security_hardening.sql` is applied in Supabase).
- **Authorization & RBAC:** Ready after `T2-SEC-001` fix.
- **Database Security:** Ready after running pending migrations `0004`–`0008` in Supabase SQL Editor.
- **API Security:** Ready; add Upstash Redis env vars on Render if scaling beyond 1 backend instance.
- **Infrastructure Configuration:** Owner verification required for Cloudflare WAF rules, Render `ALLOWED_ORIGINS` (`https://...`), Supabase Auth settings, and automated backup restoration.

---

## 12. Final Summary

**Status: Ready for production after required migrations & deployment verification.**

Before going live with these changes, the owner must:
1. Run pending SQL migrations in Supabase SQL Editor in order: `0004_enquiries.sql` → `0005_enquiry_batches.sql` → `0006_performance_indexes.sql` → `0007_enquiry_four_statuses.sql` → `0008_security_hardening.sql`.
2. Commit and push to GitHub so Render and Vercel deploy the updated backend and frontend.
3. Verify Supabase Auth settings (email confirmation disabled, session timeouts), Render `ALLOWED_ORIGINS` (`https://t2-bookings-rho.vercel.app`), optional Upstash Redis keys for distributed rate limiting, and Cloudflare WAF rules.
4. Plan follow-up hardening for non-atomic payment/GST row locking (`T2-SEC-004`), nonce-based frontend CSP (`T2-SEC-008`), and major dependency upgrades (`zod` v4, `next` 16).
