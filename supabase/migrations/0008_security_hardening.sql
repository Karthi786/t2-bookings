-- =============================================================================
-- T2 Adventures OMS — Migration 0008: Security Hardening (Approval Bypass Fix)
-- Ensures direct Supabase Auth signups can never bypass Owner approval.
-- =============================================================================

CREATE OR REPLACE FUNCTION protect_profile_role()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Self-registration via anon/authenticated can never assign owner/manager
    -- or activate the account before Owner approval.
    IF current_setting('role', true) IN ('anon', 'authenticated') THEN
      NEW.role := 'team';
      NEW.is_active := FALSE;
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

  -- Always start as inactive 'team' pending explicit Owner approval
  INSERT INTO profiles (id, email, full_name, role, is_active)
  VALUES (NEW.id, lower(NEW.email), v_name, 'team', FALSE)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;
