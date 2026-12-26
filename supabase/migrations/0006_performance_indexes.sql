-- =============================================================================
-- T2 Adventures OMS — Migration 0006: Performance Indexes for Analytics & Search
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_bookings_pkg_dep_created
  ON bookings(package_id, departure_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bookings_dest_created
  ON bookings(lower(COALESCE(destination_snapshot, '')), created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bookings_status_created
  ON bookings(booking_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_booking_valid
  ON payments(booking_id)
  WHERE is_voided = FALSE;

CREATE INDEX IF NOT EXISTS idx_customers_whatsapp
  ON customers(whatsapp_number);
