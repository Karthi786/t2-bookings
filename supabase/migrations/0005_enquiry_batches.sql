-- =============================================================================
-- T2 Adventures OMS — Migration 0005: Package-Based Batch Selection on Enquiries
-- =============================================================================

ALTER TABLE enquiries
  ADD COLUMN IF NOT EXISTS interested_departure_id UUID NULL REFERENCES package_departures(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS expected_travel_end_date DATE NULL;

CREATE INDEX IF NOT EXISTS idx_enquiries_departure ON enquiries(interested_departure_id);
