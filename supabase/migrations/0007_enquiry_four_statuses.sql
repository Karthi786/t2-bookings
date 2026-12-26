-- =============================================================================
-- T2 Adventures OMS — Migration 0007: Enforce 4 Enquiry Statuses (Remove 'new')
-- Allowed statuses: 'follow_up', 'interested', 'converted', 'lost'
-- Status is mandatory with NO default value.
-- =============================================================================

-- 1. Migrate any legacy 'new' records cleanly to 'follow_up'
UPDATE public.enquiries
SET status = 'follow_up'
WHERE status::text = 'new';

-- 2. Replace enum with strictly the 4 allowed statuses and drop default
DO $$ BEGIN
  CREATE TYPE enquiry_status_v2 AS ENUM ('follow_up', 'interested', 'converted', 'lost');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Drop partial index referencing the old enum literal before altering column type
DROP INDEX IF EXISTS idx_enquiries_follow_up_date;

ALTER TABLE public.enquiries
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE enquiry_status_v2 USING status::text::enquiry_status_v2;

DROP TYPE IF EXISTS enquiry_status;
ALTER TYPE enquiry_status_v2 RENAME TO enquiry_status;

CREATE INDEX IF NOT EXISTS idx_enquiries_follow_up_date ON public.enquiries(next_follow_up_date)
  WHERE status NOT IN ('converted', 'lost') AND next_follow_up_date IS NOT NULL;
