-- =============================================================================
-- T2 Adventures OMS — Migration 0001: Phase 1 Core Schema (+ Phase 2 Foundations)
-- Target: Supabase PostgreSQL 15+
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('owner', 'manager', 'team');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE package_status AS ENUM ('draft', 'active', 'inactive');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE pricing_unit AS ENUM ('per_person', 'per_couple', 'per_vehicle', 'fixed_group');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE departure_status AS ENUM ('available', 'full', 'closed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE customer_type AS ENUM ('solo', 'couple', 'group');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE customer_source AS ENUM ('whatsapp', 'phone_call', 'instagram', 'website', 'referral', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE booking_status AS ENUM ('draft', 'enquiry', 'confirmed', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE program_status AS ENUM ('upcoming', 'in_progress', 'completed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_method AS ENUM ('upi', 'bank_transfer', 'cash', 'card', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_type AS ENUM ('advance', 'installment', 'final', 'refund', 'adjustment');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- Utility Functions
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Sequences for human-readable unique references
CREATE SEQUENCE IF NOT EXISTS customer_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS booking_code_seq START 1;

CREATE OR REPLACE FUNCTION generate_customer_code()
RETURNS TEXT AS $$
BEGIN
  RETURN 'T2C-' || LPAD(nextval('customer_code_seq')::TEXT, 5, '0');
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION generate_booking_code()
RETURNS TEXT AS $$
BEGIN
  RETURN 'T2B-' || LPAD(nextval('booking_code_seq')::TEXT, 5, '0');
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- App Settings (singleton row)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name TEXT NOT NULL DEFAULT 'T2 Adventures',
  registration_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  default_gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 5.00 CHECK (default_gst_rate >= 0 AND default_gst_rate <= 100),
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_settings (id, company_name, registration_enabled, default_gst_rate)
VALUES (1, 'T2 Adventures', TRUE, 5.00)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- Profiles (linked 1:1 with auth.users)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 1 AND char_length(full_name) <= 120),
  role user_role NOT NULL DEFAULT 'team',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_active ON profiles(is_active);
CREATE INDEX IF NOT EXISTS idx_profiles_email_lower ON profiles(lower(email));

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Helper role checks for RLS (SECURITY DEFINER with fixed search_path)
CREATE OR REPLACE FUNCTION current_user_role()
RETURNS user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM profiles WHERE id = auth.uid() AND is_active = TRUE;
$$;

CREATE OR REPLACE FUNCTION is_active_employee()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND is_active = TRUE);
$$;

-- Enforce that direct profile inserts always default to 'team' unless run by DB admin/service_role
CREATE OR REPLACE FUNCTION protect_profile_role()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Self-registration via authenticated/anon can never assign owner/manager
    IF current_setting('role', true) IN ('anon', 'authenticated') THEN
      NEW.role := 'team';
      NEW.is_active := TRUE;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      IF current_setting('role', true) IN ('anon', 'authenticated') THEN
        IF current_user_role() IS DISTINCT FROM 'owner' THEN
          RAISE EXCEPTION 'Only an active owner may change employee role or activation status';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_role ON profiles;
CREATE TRIGGER trg_protect_profile_role
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION protect_profile_role();

-- Auto-create profile on auth.users signup; always forces 'team' role
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
  v_reg_enabled BOOLEAN;
BEGIN
  SELECT registration_enabled INTO v_reg_enabled FROM app_settings WHERE id = 1;
  IF current_setting('role', true) IN ('anon', 'authenticated') AND NOT COALESCE(v_reg_enabled, FALSE) THEN
    RAISE EXCEPTION 'New employee registration is currently disabled';
  END IF;

  v_name := COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''), split_part(NEW.email, '@', 1));
  v_name := left(v_name, 120);

  INSERT INTO profiles (id, email, full_name, role, is_active)
  VALUES (NEW.id, lower(NEW.email), v_name, 'team', TRUE)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- -----------------------------------------------------------------------------
-- Packages
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 1 AND char_length(name) <= 180),
  destination TEXT NOT NULL DEFAULT '' CHECK (char_length(destination) <= 120),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  duration_days INTEGER NULL CHECK (duration_days IS NULL OR (duration_days >= 1 AND duration_days <= 365)),
  duration_nights INTEGER NULL CHECK (duration_nights IS NULL OR (duration_nights >= 0 AND duration_nights <= 365)),
  itinerary TEXT NOT NULL DEFAULT '' CHECK (char_length(itinerary) <= 20000),
  status package_status NOT NULL DEFAULT 'draft',
  created_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  updated_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_active_package_destination CHECK (status <> 'active' OR char_length(trim(destination)) > 0)
);

CREATE INDEX IF NOT EXISTS idx_packages_status ON packages(status);
CREATE INDEX IF NOT EXISTS idx_packages_destination_lower ON packages(lower(destination));
CREATE INDEX IF NOT EXISTS idx_packages_created_at ON packages(created_at DESC);

DROP TRIGGER IF EXISTS trg_packages_updated_at ON packages;
CREATE TRIGGER trg_packages_updated_at
  BEFORE UPDATE ON packages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Package Categories & Pricing
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS package_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id UUID NOT NULL REFERENCES packages(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 1 AND char_length(name) <= 120),
  pricing_unit pricing_unit NOT NULL DEFAULT 'per_person',
  price NUMERIC(12, 2) NOT NULL CHECK (price >= 0 AND price <= 99999999.99),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_package_categories_pkg ON package_categories(package_id);
CREATE INDEX IF NOT EXISTS idx_package_categories_active ON package_categories(package_id, is_active);

DROP TRIGGER IF EXISTS trg_package_categories_updated_at ON package_categories;
CREATE TRIGGER trg_package_categories_updated_at
  BEFORE UPDATE ON package_categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Package Departures (Multiple Available Travel Dates)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS package_departures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id UUID NOT NULL REFERENCES packages(id) ON DELETE RESTRICT,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  available_seats INTEGER NULL CHECK (available_seats IS NULL OR (available_seats >= 0 AND available_seats <= 10000)),
  status departure_status NOT NULL DEFAULT 'available',
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_departure_dates CHECK (end_date >= start_date),
  CONSTRAINT uq_package_departure_dates UNIQUE (package_id, start_date, end_date)
);

CREATE INDEX IF NOT EXISTS idx_package_departures_pkg ON package_departures(package_id);
CREATE INDEX IF NOT EXISTS idx_package_departures_dates ON package_departures(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_package_departures_status ON package_departures(status);

DROP TRIGGER IF EXISTS trg_package_departures_updated_at ON package_departures;
CREATE TRIGGER trg_package_departures_updated_at
  BEFORE UPDATE ON package_departures
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Customers (all user-facing fields optional during initial registration)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_code TEXT NOT NULL UNIQUE DEFAULT generate_customer_code(),
  full_name TEXT NULL CHECK (full_name IS NULL OR char_length(full_name) <= 180),
  primary_mobile TEXT NULL CHECK (primary_mobile IS NULL OR char_length(primary_mobile) <= 32),
  whatsapp_number TEXT NULL CHECK (whatsapp_number IS NULL OR char_length(whatsapp_number) <= 32),
  email TEXT NULL CHECK (email IS NULL OR char_length(email) <= 254),
  alternate_mobile TEXT NULL CHECK (alternate_mobile IS NULL OR char_length(alternate_mobile) <= 32),
  customer_type customer_type NULL,
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  internal_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(internal_notes) <= 4000),
  special_requirements TEXT NOT NULL DEFAULT '' CHECK (char_length(special_requirements) <= 4000),
  customer_source customer_source NULL,
  payment_qr_shared BOOLEAN NULL,
  created_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  updated_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_code ON customers(customer_code);
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(primary_mobile);
CREATE INDEX IF NOT EXISTS idx_customers_name_lower ON customers(lower(COALESCE(full_name, '')));
CREATE INDEX IF NOT EXISTS idx_customers_source ON customers(customer_source);
CREATE INDEX IF NOT EXISTS idx_customers_created_at ON customers(created_at DESC);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Bookings (with immutable historical package/category/departure snapshots)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code TEXT NOT NULL UNIQUE DEFAULT generate_booking_code(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  package_id UUID NULL REFERENCES packages(id) ON DELETE RESTRICT,
  category_id UUID NULL REFERENCES package_categories(id) ON DELETE RESTRICT,
  departure_id UUID NULL REFERENCES package_departures(id) ON DELETE RESTRICT,

  -- Historical snapshot fields (never mutated by package edits)
  package_name_snapshot TEXT NULL CHECK (package_name_snapshot IS NULL OR char_length(package_name_snapshot) <= 180),
  destination_snapshot TEXT NULL CHECK (destination_snapshot IS NULL OR char_length(destination_snapshot) <= 120),
  category_name_snapshot TEXT NULL CHECK (category_name_snapshot IS NULL OR char_length(category_name_snapshot) <= 120),
  pricing_unit_snapshot pricing_unit NULL,
  list_price_snapshot NUMERIC(12, 2) NULL CHECK (list_price_snapshot IS NULL OR (list_price_snapshot >= 0 AND list_price_snapshot <= 99999999.99)),
  travel_start_snapshot DATE NULL,
  travel_end_snapshot DATE NULL,
  duration_days_snapshot INTEGER NULL CHECK (duration_days_snapshot IS NULL OR (duration_days_snapshot >= 1 AND duration_days_snapshot <= 365)),
  duration_nights_snapshot INTEGER NULL CHECK (duration_nights_snapshot IS NULL OR (duration_nights_snapshot >= 0 AND duration_nights_snapshot <= 365)),

  -- Pricing & PAX
  customer_type customer_type NULL,
  number_of_persons INTEGER NULL CHECK (number_of_persons IS NULL OR (number_of_persons >= 1 AND number_of_persons <= 500)),
  package_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (package_amount >= 0 AND package_amount <= 99999999.99),
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0 AND discount_amount <= 99999999.99),
  final_agreed_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (final_agreed_amount >= 0 AND final_agreed_amount <= 99999999.99),
  price_overridden BOOLEAN NOT NULL DEFAULT FALSE,
  price_override_reason TEXT NULL CHECK (price_override_reason IS NULL OR char_length(price_override_reason) <= 500),

  -- Statuses & Assignment
  booking_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  booking_status booking_status NOT NULL DEFAULT 'draft',
  program_status program_status NOT NULL DEFAULT 'upcoming',
  assigned_employee_id UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,

  -- Notes & Metadata
  booking_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(booking_notes) <= 4000),
  internal_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(internal_notes) <= 4000),
  special_requirements TEXT NOT NULL DEFAULT '' CHECK (char_length(special_requirements) <= 4000),
  customer_source customer_source NULL,
  payment_qr_shared BOOLEAN NULL,

  created_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  updated_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_code ON bookings(booking_code);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_package ON bookings(package_id);
CREATE INDEX IF NOT EXISTS idx_bookings_category ON bookings(category_id);
CREATE INDEX IF NOT EXISTS idx_bookings_departure ON bookings(departure_id);
CREATE INDEX IF NOT EXISTS idx_bookings_destination_lower ON bookings(lower(COALESCE(destination_snapshot, '')));
CREATE INDEX IF NOT EXISTS idx_bookings_travel_dates ON bookings(travel_start_snapshot, travel_end_snapshot);
CREATE INDEX IF NOT EXISTS idx_bookings_booking_date ON bookings(booking_date DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(booking_status);
CREATE INDEX IF NOT EXISTS idx_bookings_program_status ON bookings(program_status);
CREATE INDEX IF NOT EXISTS idx_bookings_assigned_emp ON bookings(assigned_employee_id);
CREATE INDEX IF NOT EXISTS idx_bookings_created_at ON bookings(created_at DESC);

DROP TRIGGER IF EXISTS trg_bookings_updated_at ON bookings;
CREATE TRIGGER trg_bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Payments (Phase 1 foundation for initial advance; Phase 2 full ledger)
-- Separate transaction rows; never silently overwritten or deleted
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  payment_type payment_type NOT NULL DEFAULT 'advance',
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0 AND amount <= 99999999.99),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method payment_method NOT NULL DEFAULT 'upi',
  transaction_reference TEXT NOT NULL DEFAULT '' CHECK (char_length(transaction_reference) <= 180),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  is_voided BOOLEAN NOT NULL DEFAULT FALSE,
  void_reason TEXT NULL CHECK (void_reason IS NULL OR char_length(void_reason) <= 500),
  voided_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  voided_at TIMESTAMPTZ NULL,
  recorded_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_method ON payments(payment_method);
CREATE INDEX IF NOT EXISTS idx_payments_voided ON payments(booking_id, is_voided);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Audit Logs (append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  actor_role TEXT NULL,
  action TEXT NOT NULL CHECK (char_length(action) <= 120),
  entity_type TEXT NOT NULL CHECK (char_length(entity_type) <= 80),
  entity_id UUID NULL,
  old_values JSONB NULL,
  new_values JSONB NULL,
  metadata JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

-- Prevent updates/deletes on audit_logs even from authenticated users
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- -----------------------------------------------------------------------------
-- Row Level Security (RLS) on ALL tables
-- -----------------------------------------------------------------------------
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE package_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE package_departures ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- app_settings
CREATE POLICY app_settings_read ON app_settings
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY app_settings_owner_update ON app_settings
  FOR UPDATE TO authenticated
  USING (current_user_role() = 'owner')
  WITH CHECK (current_user_role() = 'owner');

-- profiles
CREATE POLICY profiles_read ON profiles
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY profiles_update_self_name ON profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() AND is_active_employee())
  WITH CHECK (id = auth.uid() AND is_active_employee());

CREATE POLICY profiles_owner_manage ON profiles
  FOR ALL TO authenticated
  USING (current_user_role() = 'owner')
  WITH CHECK (current_user_role() = 'owner');

-- packages
CREATE POLICY packages_read ON packages
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY packages_insert ON packages
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());

CREATE POLICY packages_update ON packages
  FOR UPDATE TO authenticated
  USING (is_active_employee())
  WITH CHECK (is_active_employee());

-- package_categories
CREATE POLICY package_categories_read ON package_categories
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY package_categories_write ON package_categories
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());

CREATE POLICY package_categories_update ON package_categories
  FOR UPDATE TO authenticated
  USING (is_active_employee())
  WITH CHECK (is_active_employee());

CREATE POLICY package_categories_delete ON package_categories
  FOR DELETE TO authenticated
  USING (current_user_role() IN ('owner', 'manager'));

-- package_departures
CREATE POLICY package_departures_read ON package_departures
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY package_departures_write ON package_departures
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());

CREATE POLICY package_departures_update ON package_departures
  FOR UPDATE TO authenticated
  USING (is_active_employee())
  WITH CHECK (is_active_employee());

CREATE POLICY package_departures_delete ON package_departures
  FOR DELETE TO authenticated
  USING (current_user_role() IN ('owner', 'manager'));

-- customers
CREATE POLICY customers_read ON customers
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY customers_write ON customers
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());

CREATE POLICY customers_update ON customers
  FOR UPDATE TO authenticated
  USING (is_active_employee())
  WITH CHECK (is_active_employee());

-- bookings
CREATE POLICY bookings_read ON bookings
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY bookings_write ON bookings
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());

CREATE POLICY bookings_update ON bookings
  FOR UPDATE TO authenticated
  USING (is_active_employee())
  WITH CHECK (is_active_employee());

-- payments (append-only for team; voiding only by manager/owner)
CREATE POLICY payments_read ON payments
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY payments_insert ON payments
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());

CREATE POLICY payments_void_mgr ON payments
  FOR UPDATE TO authenticated
  USING (current_user_role() IN ('owner', 'manager'))
  WITH CHECK (current_user_role() IN ('owner', 'manager'));

-- Prevent silent mutation or un-voiding of payment ledger rows
CREATE OR REPLACE FUNCTION protect_payment_ledger()
RETURNS TRIGGER AS $$
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    IF NEW.booking_id IS DISTINCT FROM OLD.booking_id
      OR NEW.payment_type IS DISTINCT FROM OLD.payment_type
      OR NEW.amount IS DISTINCT FROM OLD.amount
      OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
      OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
      OR NEW.transaction_reference IS DISTINCT FROM OLD.transaction_reference
      OR (OLD.is_voided = TRUE AND NEW.is_voided = FALSE) THEN
      RAISE EXCEPTION 'Payment transactions cannot be silently modified or un-voided';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_payment_ledger ON payments;
CREATE TRIGGER trg_protect_payment_ledger
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION protect_payment_ledger();

-- audit_logs (read only for owner/manager; writes strictly via backend service_role)
CREATE POLICY audit_logs_read ON audit_logs
  FOR SELECT TO authenticated
  USING (current_user_role() IN ('owner', 'manager'));
