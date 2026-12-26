-- =============================================================================
-- T2 Adventures OMS — Migration 0004: Enquiry Management Module
-- Builds cleanly on 0001_phase1_core.sql & 0002_phase2_financials.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Enums (exact 5-stage pipeline; do not add extra stages)
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE enquiry_status AS ENUM ('new', 'follow_up', 'interested', 'converted', 'lost');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- Sequence & Human-Readable Enquiry Code Generator (T2E-00001)
-- -----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS enquiry_code_seq START 1;

CREATE OR REPLACE FUNCTION generate_enquiry_code()
RETURNS TEXT AS $$
BEGIN
  RETURN 'T2E-' || LPAD(nextval('enquiry_code_seq')::TEXT, 5, '0');
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- Enquiries
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_code TEXT NOT NULL UNIQUE DEFAULT generate_enquiry_code(),

  -- Customer & contact details (all optional; encouraged to provide >= 1 contact)
  full_name TEXT NULL CHECK (full_name IS NULL OR char_length(full_name) <= 180),
  mobile_number TEXT NULL CHECK (mobile_number IS NULL OR char_length(mobile_number) <= 32),
  mobile_digits TEXT NULL CHECK (mobile_digits IS NULL OR char_length(mobile_digits) <= 20),

  -- Trip interest
  interested_destination TEXT NULL CHECK (interested_destination IS NULL OR char_length(interested_destination) <= 120),
  interested_package_id UUID NULL REFERENCES packages(id) ON DELETE SET NULL,
  interested_package_name_snapshot TEXT NULL CHECK (interested_package_name_snapshot IS NULL OR char_length(interested_package_name_snapshot) <= 180),
  number_of_persons INTEGER NULL CHECK (number_of_persons IS NULL OR (number_of_persons >= 1 AND number_of_persons <= 500)),
  expected_travel_date DATE NULL,
  enquiry_source customer_source NULL,
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 4000),

  -- 5-stage pipeline & follow-up scheduling
  status enquiry_status NOT NULL DEFAULT 'new',
  next_follow_up_date DATE NULL,

  -- Ownership / assignment
  assigned_employee_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,

  -- Conversion linkage (set automatically on booking creation)
  converted_customer_id UUID NULL REFERENCES customers(id) ON DELETE SET NULL,
  converted_booking_id UUID NULL REFERENCES bookings(id) ON DELETE SET NULL,
  converted_at TIMESTAMPTZ NULL,

  -- Audit columns
  created_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  updated_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiries_code ON enquiries(enquiry_code);
CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries(status);
CREATE INDEX IF NOT EXISTS idx_enquiries_assigned_emp ON enquiries(assigned_employee_id);
CREATE INDEX IF NOT EXISTS idx_enquiries_follow_up_date ON enquiries(next_follow_up_date)
  WHERE status NOT IN ('converted', 'lost') AND next_follow_up_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_enquiries_mobile_digits ON enquiries(mobile_digits);
CREATE INDEX IF NOT EXISTS idx_enquiries_destination_lower ON enquiries(lower(COALESCE(interested_destination, '')));
CREATE INDEX IF NOT EXISTS idx_enquiries_package ON enquiries(interested_package_id);
CREATE INDEX IF NOT EXISTS idx_enquiries_travel_date ON enquiries(expected_travel_date);
CREATE INDEX IF NOT EXISTS idx_enquiries_created_at ON enquiries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_converted_booking ON enquiries(converted_booking_id);

DROP TRIGGER IF EXISTS trg_enquiries_updated_at ON enquiries;
CREATE TRIGGER trg_enquiries_updated_at
  BEFORE UPDATE ON enquiries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Clear follow-up reminders when converted/lost and protect ownership fields
CREATE OR REPLACE FUNCTION protect_enquiry_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Normalize mobile_digits automatically (trailing 10 digits when > 10)
  IF NEW.mobile_number IS NOT NULL THEN
    NEW.mobile_digits := NULLIF(regexp_replace(NEW.mobile_number, '\D', '', 'g'), '');
    IF NEW.mobile_digits IS NOT NULL AND char_length(NEW.mobile_digits) > 10 THEN
      NEW.mobile_digits := right(NEW.mobile_digits, 10);
    END IF;
  ELSE
    NEW.mobile_digits := NULL;
  END IF;

  -- Automatically clear follow-up reminders once an enquiry reaches terminal state
  IF NEW.status IN ('converted', 'lost') THEN
    NEW.next_follow_up_date := NULL;
  END IF;

  -- Protect employee assignment / created_by for direct client access
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      IF current_user_role() NOT IN ('owner', 'manager') THEN
        NEW.assigned_employee_id := auth.uid();
      END IF;
      NEW.created_by := auth.uid();
      NEW.updated_by := auth.uid();
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.assigned_employee_id IS DISTINCT FROM OLD.assigned_employee_id
         AND current_user_role() NOT IN ('owner', 'manager') THEN
        RAISE EXCEPTION 'Only an owner or manager may reassign an enquiry';
      END IF;
      NEW.created_by := OLD.created_by;
      NEW.updated_by := auth.uid();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_enquiry_invariants ON enquiries;
CREATE TRIGGER trg_protect_enquiry_invariants
  BEFORE INSERT OR UPDATE ON enquiries
  FOR EACH ROW EXECUTE FUNCTION protect_enquiry_invariants();

-- -----------------------------------------------------------------------------
-- Enquiry Activity History & Notes (append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS enquiry_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  actor_id UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL CHECK (activity_type IN (
    'created',
    'updated',
    'status_changed',
    'follow_up_updated',
    'reassigned',
    'note',
    'converted'
  )),
  summary TEXT NOT NULL CHECK (char_length(trim(summary)) >= 1 AND char_length(summary) <= 2000),
  metadata JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiry_activities_enquiry ON enquiry_activities(enquiry_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiry_activities_actor ON enquiry_activities(actor_id);

CREATE OR REPLACE FUNCTION prevent_enquiry_activity_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow cascading cleanup solely when the parent enquiry row has already been deleted
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.enquiries WHERE id = OLD.enquiry_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Enquiry activity history is append-only and cannot be modified or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_enquiry_activities_immutable ON enquiry_activities;
CREATE TRIGGER trg_enquiry_activities_immutable
  BEFORE UPDATE OR DELETE ON enquiry_activities
  FOR EACH ROW EXECUTE FUNCTION prevent_enquiry_activity_mutation();

-- -----------------------------------------------------------------------------
-- Row Level Security (RLS)
-- -----------------------------------------------------------------------------
ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE enquiry_activities ENABLE ROW LEVEL SECURITY;

-- Enquiries: owners/managers see all; team members see/manage only their assigned enquiries
CREATE POLICY enquiries_read ON enquiries
  FOR SELECT TO authenticated
  USING (
    is_active_employee()
    AND (current_user_role() IN ('owner', 'manager') OR assigned_employee_id = auth.uid())
  );

CREATE POLICY enquiries_insert ON enquiries
  FOR INSERT TO authenticated
  WITH CHECK (
    is_active_employee()
    AND (current_user_role() IN ('owner', 'manager') OR assigned_employee_id = auth.uid())
  );

CREATE POLICY enquiries_update ON enquiries
  FOR UPDATE TO authenticated
  USING (
    is_active_employee()
    AND (current_user_role() IN ('owner', 'manager') OR assigned_employee_id = auth.uid())
  )
  WITH CHECK (
    is_active_employee()
    AND (current_user_role() IN ('owner', 'manager') OR assigned_employee_id = auth.uid())
  );

CREATE POLICY enquiries_delete ON enquiries
  FOR DELETE TO authenticated
  USING (current_user_role() IN ('owner', 'manager'));

-- Enquiry activities: readable/insertable only for enquiries visible to the caller
CREATE POLICY enquiry_activities_read ON enquiry_activities
  FOR SELECT TO authenticated
  USING (
    is_active_employee()
    AND EXISTS (
      SELECT 1 FROM enquiries e
      WHERE e.id = enquiry_activities.enquiry_id
        AND (current_user_role() IN ('owner', 'manager') OR e.assigned_employee_id = auth.uid())
    )
  );

CREATE POLICY enquiry_activities_insert ON enquiry_activities
  FOR INSERT TO authenticated
  WITH CHECK (
    is_active_employee()
    AND actor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM enquiries e
      WHERE e.id = enquiry_activities.enquiry_id
        AND (current_user_role() IN ('owner', 'manager') OR e.assigned_employee_id = auth.uid())
    )
  );
