-- =============================================================================
-- T2 Adventures OMS — Migration 0003: Daily Booking ID format (DDMMYYYY001)
-- Optional: Backend API already generates DDMMYYYY001..999 automatically.
-- =============================================================================

CREATE OR REPLACE FUNCTION generate_booking_code()
RETURNS TEXT AS $$
DECLARE
  v_prefix TEXT;
  v_max INTEGER;
BEGIN
  v_prefix := to_char(NOW() AT TIME ZONE 'Asia/Kolkata', 'DDMMYYYY');
  SELECT COALESCE(MAX(NULLIF(substring(booking_code FROM 9 FOR 3), '')::INTEGER), 0)
    INTO v_max
    FROM public.bookings
   WHERE booking_code LIKE v_prefix || '%'
     AND char_length(booking_code) = 11
     AND substring(booking_code FROM 9 FOR 3) ~ '^[0-9]{3}$';

  RETURN v_prefix || LPAD(LEAST(v_max + 1, 999)::TEXT, 3, '0');
END;
$$ LANGUAGE plpgsql;
