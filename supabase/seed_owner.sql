-- =============================================================================
-- Manual Owner Bootstrap Script (Run ONLY in Supabase SQL Editor after setup)
-- Never expose owner promotion through a public HTTP endpoint.
--
-- Steps:
-- 1. Create Karthik's account via the Registration page (or Supabase Auth UI)
--    with email confirmations DISABLED in Supabase Auth settings.
-- 2. Replace the email below with Karthik's login ID and run once:
-- =============================================================================

UPDATE public.profiles
SET role = 'owner', is_active = TRUE
WHERE lower(email) = lower('karthik@example.com');

-- Verify:
SELECT id, email, full_name, role, is_active
FROM public.profiles
WHERE role = 'owner';
