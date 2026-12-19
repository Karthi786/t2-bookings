# T2 Adventures — Package, Customer & Booking Analytics Management System (V1.0)

Centralized internal Operations Management System (OMS) for T2 Adventures covering **Phase 1 (Core Application)** and **Phase 2 (Payments Ledger, GST, WhatsApp Confirmations, PDF Receipts, Excel/PDF Reporting)** on a single shared Next.js + Express + Supabase PostgreSQL architecture.

## Architecture

- **`apps/web/`** — Next.js (App Router) + TypeScript + Tailwind CSS (deploy to **Vercel**, e.g. `app.t2adventures.com`)
- **`apps/api/`** — Node.js + Express + TypeScript + Zod + ExcelJS + PDFKit (deploy to **Render**, e.g. `api.t2adventures.com`)
- **`supabase/migrations/`** — Shared PostgreSQL schema with Row Level Security (RLS), immutable historical snapshots, append-only audit logs, and separate Phase 2 migration
- **`THREAT-MODEL.md`** — Draft threat model aligned with Cloudflare's `security-audit` skill

## 1. Supabase Setup

1. Create a Supabase project.
2. In **Authentication → Providers → Email**:
   - Enable Email + Password authentication.
   - **Disable** "Confirm email" (employees use dummy email-style login IDs; no real inbox or OTP is required).
   - **Recommended**: In **Authentication → Settings**, disable "Allow new users to sign up" so all registrations flow exclusively through the backend API `/api/auth/register` (which enforces the Owner's `registration_enabled` toggle, duplicate checks, and audit logging). The backend uses `auth.admin.createUser` so employee registration still works when the Owner enables it.
3. In **SQL Editor**, execute the migrations in order:
   1. `supabase/migrations/0001_phase1_core.sql`
   2. `supabase/migrations/0002_phase2_financials.sql`
4. Copy your Project URL, Anon Key, and Service Role Key into `apps/api/.env` (**never** put `SUPABASE_SERVICE_ROLE_KEY` in `apps/web`).

## 2. Local Development

### Backend API (`apps/api`)
```bash
cd apps/api
cp .env.example .env
# Fill SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
npm install
npm run dev
```
Runs at `http://localhost:4000` (`/health`).

### Frontend (`apps/web`)
```bash
cd apps/web
cp .env.example .env.local
# NEXT_PUBLIC_API_URL=http://localhost:4000
npm install
npm run dev
```
Runs at `http://localhost:3000`.

## 3. Secure Owner Bootstrap

1. Register Karthik's employee account via `/register` (it receives the `team` role by default).
2. Run `supabase/seed_owner.sql` in the **Supabase SQL Editor** (replacing the login ID with Karthik's actual ID) to promote it to `owner`.
3. Karthik can then manage employee roles and toggle **New Employee Registration** ON/OFF from `/settings`.

## 4. Verification Commands

```bash
# Backend typecheck, build & security unit tests
cd apps/api
npm run typecheck
npm run build
npm test

# Frontend typecheck & production build
cd ../web
npm run typecheck
npm run build
```

## 5. Production Deployment

- **Frontend (Vercel)**: Set Root Directory to `apps/web`, configure `NEXT_PUBLIC_API_URL=https://api.t2adventures.com`.
- **Backend (Render)**: Set Root Directory to `apps/api`, Build Command `npm install && npm run build`, Start Command `npm start`, configure `ALLOWED_ORIGINS=https://app.t2adventures.com`, `TRUST_PROXY=1`, and Supabase keys.
- **Security (Cloudflare)**: Proxy DNS with Full (Strict) TLS, WAF managed rules, and rate-limiting rules on `/api/auth/*`.
- **Backups**: Enable Supabase Point-in-Time Recovery / scheduled daily PostgreSQL backups and periodically test restoration.
