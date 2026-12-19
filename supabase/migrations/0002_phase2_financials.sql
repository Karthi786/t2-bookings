-- =============================================================================
-- T2 Adventures OMS — Migration 0002: Phase 2 Financial, GST, Receipts & Comms
-- Builds cleanly on 0001_phase1_core.sql without restructuring core tables
-- =============================================================================

DO $$ BEGIN
  CREATE TYPE gst_status AS ENUM ('not_applicable', 'pending', 'partially_paid', 'paid');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE communication_type AS ENUM (
    'booking_confirmation',
    'payment_confirmation',
    'full_payment_confirmation',
    'custom'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE SEQUENCE IF NOT EXISTS receipt_number_seq START 1;

CREATE OR REPLACE FUNCTION generate_receipt_number()
RETURNS TEXT AS $$
BEGIN
  RETURN 'T2R-' || LPAD(nextval('receipt_number_seq')::TEXT, 5, '0');
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- GST Records (1:1 per booking; kept strictly separate from package payments)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gst_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE RESTRICT,
  gst_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  gst_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (gst_percentage >= 0 AND gst_percentage <= 100),
  gst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (gst_amount >= 0 AND gst_amount <= 99999999.99),
  gst_paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (gst_paid_amount >= 0 AND gst_paid_amount <= 99999999.99),
  gst_outstanding NUMERIC(12, 2) GENERATED ALWAYS AS (GREATEST(gst_amount - gst_paid_amount, 0)) STORED,
  gstin TEXT NOT NULL DEFAULT '' CHECK (char_length(gstin) <= 32),
  gst_invoice_ref TEXT NOT NULL DEFAULT '' CHECK (char_length(gst_invoice_ref) <= 120),
  gst_status gst_status NOT NULL DEFAULT 'not_applicable',
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  updated_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gst_records_status ON gst_records(gst_status);
CREATE INDEX IF NOT EXISTS idx_gst_records_applicable ON gst_records(gst_applicable);

DROP TRIGGER IF EXISTS trg_gst_records_updated_at ON gst_records;
CREATE TRIGGER trg_gst_records_updated_at
  BEFORE UPDATE ON gst_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Separate GST payment ledger
CREATE TABLE IF NOT EXISTS gst_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gst_record_id UUID NOT NULL REFERENCES gst_records(id) ON DELETE RESTRICT,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gst_tx_record ON gst_transactions(gst_record_id);
CREATE INDEX IF NOT EXISTS idx_gst_tx_booking ON gst_transactions(booking_id);

-- -----------------------------------------------------------------------------
-- Receipts (Payment receipts — distinct from GST tax invoices)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number TEXT NOT NULL UNIQUE DEFAULT generate_receipt_number(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  snapshot_json JSONB NOT NULL,
  print_count INTEGER NOT NULL DEFAULT 0 CHECK (print_count >= 0),
  generated_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_receipts_booking ON receipts(booking_id);
CREATE INDEX IF NOT EXISTS idx_receipts_payment ON receipts(payment_id);
CREATE INDEX IF NOT EXISTS idx_receipts_number ON receipts(receipt_number);

-- -----------------------------------------------------------------------------
-- Communication Logs (WhatsApp confirmations & duplicate prevention)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS communication_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  payment_id UUID NULL REFERENCES payments(id) ON DELETE RESTRICT,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel = 'whatsapp'),
  message_type communication_type NOT NULL,
  recipient_phone TEXT NOT NULL DEFAULT '' CHECK (char_length(recipient_phone) <= 32),
  message_body TEXT NOT NULL CHECK (char_length(message_body) <= 4000),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('prepared', 'sent')),
  idempotency_key TEXT NULL UNIQUE,
  sent_by UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comm_logs_booking ON communication_logs(booking_id);
CREATE INDEX IF NOT EXISTS idx_comm_logs_payment ON communication_logs(payment_id);
CREATE INDEX IF NOT EXISTS idx_comm_logs_type ON communication_logs(message_type);

-- -----------------------------------------------------------------------------
-- Row Level Security (RLS)
-- -----------------------------------------------------------------------------
ALTER TABLE gst_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE gst_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE communication_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY gst_records_read ON gst_records
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY gst_records_write ON gst_records
  FOR ALL TO authenticated
  USING (current_user_role() IN ('owner', 'manager'))
  WITH CHECK (current_user_role() IN ('owner', 'manager'));

CREATE POLICY gst_tx_read ON gst_transactions
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY gst_tx_write ON gst_transactions
  FOR ALL TO authenticated
  USING (current_user_role() IN ('owner', 'manager'))
  WITH CHECK (current_user_role() IN ('owner', 'manager'));

CREATE POLICY receipts_read ON receipts
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY receipts_insert ON receipts
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());

CREATE POLICY comm_logs_read ON communication_logs
  FOR SELECT TO authenticated
  USING (is_active_employee());

CREATE POLICY comm_logs_insert ON communication_logs
  FOR INSERT TO authenticated
  WITH CHECK (is_active_employee());
