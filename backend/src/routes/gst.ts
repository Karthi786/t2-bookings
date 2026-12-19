import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { fromPaise, toPaise } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import { requireAuth, requireRole } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import { createGstTransactionSchema, upsertGstSchema } from '../validators/schemas';
import type { GstStatus } from '../types/domain';

export const gstRouter = Router();

gstRouter.use(requireAuth);

function deriveGstStatus(applicable: boolean, gstAmount: number, gstPaid: number): GstStatus {
  if (!applicable) return 'not_applicable';
  const amtPaise = toPaise(gstAmount);
  const paidPaise = toPaise(gstPaid);
  if (amtPaise === 0 || paidPaise >= amtPaise) return 'paid';
  if (paidPaise > 0) return 'partially_paid';
  return 'pending';
}

gstRouter.get(
  '/summary',
  asyncHandler(async (_req, res) => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('gst_records')
      .select('gst_applicable, gst_amount, gst_paid_amount, gst_outstanding, gst_status');

    if (error) throw error;

    let paidCount = 0;
    let partialCount = 0;
    let pendingCount = 0;
    let notApplicableCount = 0;
    let collectedPaise = 0;
    let outstandingPaise = 0;

    for (const r of data ?? []) {
      if (!r.gst_applicable) {
        notApplicableCount += 1;
        continue;
      }
      collectedPaise += toPaise(Number(r.gst_paid_amount ?? 0));
      outstandingPaise += toPaise(Number(r.gst_outstanding ?? 0));
      if (r.gst_status === 'paid') paidCount += 1;
      else if (r.gst_status === 'partially_paid') partialCount += 1;
      else pendingCount += 1;
    }

    res.json({
      paidCount,
      partialCount,
      pendingCount,
      notApplicableCount,
      totalGstCollected: fromPaise(collectedPaise),
      totalGstOutstanding: fromPaise(outstandingPaise),
    });
  })
);

gstRouter.put(
  '/booking/:bookingId',
  requireRole('owner', 'manager'),
  validateBody(upsertGstSchema),
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.bookingId, 'booking ID');
    const body = req.body as {
      gstApplicable: boolean;
      gstPercentage: number;
      gstAmountOverride?: number | null;
      gstin: string;
      gstInvoiceRef: string;
      notes: string;
    };

    const supabase = getSupabaseAdmin();
    const [{ data: booking, error: bookErr }, { data: existing }] = await Promise.all([
      supabase
        .from('bookings')
        .select('id, booking_code, final_agreed_amount')
        .eq('id', bookingId)
        .single(),
      supabase.from('gst_records').select('*').eq('booking_id', bookingId).maybeSingle(),
    ]);

    if (bookErr || !booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    const baseAmountPaise = toPaise(Number(booking.final_agreed_amount ?? 0));
    let gstAmount = 0;
    if (body.gstApplicable) {
      if (body.gstAmountOverride !== null && body.gstAmountOverride !== undefined) {
        gstAmount = fromPaise(toPaise(body.gstAmountOverride));
      } else {
        gstAmount = fromPaise(Math.round((baseAmountPaise * body.gstPercentage) / 100));
      }
    }

    const gstPaid = existing ? Number(existing.gst_paid_amount ?? 0) : 0;
    const gstStatus = deriveGstStatus(body.gstApplicable, gstAmount, gstPaid);

    const payload = {
      booking_id: bookingId,
      gst_applicable: body.gstApplicable,
      gst_percentage: body.gstApplicable ? body.gstPercentage : 0,
      gst_amount: gstAmount,
      gst_paid_amount: gstPaid,
      gstin: body.gstin,
      gst_invoice_ref: body.gstInvoiceRef,
      gst_status: gstStatus,
      notes: body.notes,
      updated_by: req.authUser!.id,
    };

    const { data: saved, error: saveErr } = await supabase
      .from('gst_records')
      .upsert(payload, { onConflict: 'booking_id' })
      .select(
        'id, booking_id, gst_applicable, gst_percentage, gst_amount, gst_paid_amount, gst_outstanding, gstin, gst_invoice_ref, gst_status, notes, updated_at'
      )
      .single();

    if (saveErr || !saved) throw saveErr ?? new AppError(500, 'GST_SAVE_FAILED', 'Unable to save GST details.');

    await writeAuditLog({
      actor: req.authUser!,
      action: existing ? 'GST_RECORD_UPDATED' : 'GST_RECORD_CREATED',
      entityType: 'gst_record',
      entityId: saved.id as string,
      oldValues: existing ?? null,
      newValues: payload,
    });

    res.json({
      gst: {
        id: saved.id,
        bookingId: saved.booking_id,
        gstApplicable: saved.gst_applicable,
        gstPercentage: Number(saved.gst_percentage),
        gstAmount: Number(saved.gst_amount),
        gstPaidAmount: Number(saved.gst_paid_amount),
        gstOutstanding: Number(saved.gst_outstanding),
        gstin: saved.gstin,
        gstInvoiceRef: saved.gst_invoice_ref,
        gstStatus: saved.gst_status,
        notes: saved.notes,
        updatedAt: saved.updated_at,
      },
    });
  })
);

/**
 * Records a separate GST payment transaction (kept strictly separate from package payments).
 */
gstRouter.post(
  '/booking/:bookingId/payments',
  requireRole('owner', 'manager'),
  validateBody(createGstTransactionSchema),
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.bookingId, 'booking ID');
    const body = req.body as {
      amount: number;
      paymentDate: string;
      paymentMethod: 'upi' | 'bank_transfer' | 'cash' | 'card' | 'other';
      transactionReference: string;
      notes: string;
    };

    const supabase = getSupabaseAdmin();
    const { data: gst, error: gstErr } = await supabase
      .from('gst_records')
      .select('id, gst_applicable, gst_amount, gst_paid_amount, gst_outstanding')
      .eq('booking_id', bookingId)
      .single();

    if (gstErr || !gst) {
      throw new AppError(404, 'GST_RECORD_NOT_FOUND', 'Enable and save GST configuration for this booking first.');
    }
    if (!gst.gst_applicable) {
      throw new AppError(400, 'GST_NOT_APPLICABLE', 'GST is marked as Not Applicable for this booking.');
    }

    const amtPaise = toPaise(body.amount);
    const outstandingPaise = toPaise(Number(gst.gst_outstanding ?? 0));
    if (amtPaise > outstandingPaise) {
      throw new AppError(
        400,
        'GST_OVERPAYMENT',
        `GST payment exceeds outstanding GST balance (₹${fromPaise(outstandingPaise).toFixed(2)}).`
      );
    }

    const safeAmount = fromPaise(amtPaise);
    const { data: tx, error: txErr } = await supabase
      .from('gst_transactions')
      .insert({
        gst_record_id: gst.id,
        booking_id: bookingId,
        amount: safeAmount,
        payment_date: body.paymentDate,
        payment_method: body.paymentMethod,
        transaction_reference: body.transactionReference,
        notes: body.notes,
        recorded_by: req.authUser!.id,
      })
      .select('id, amount, payment_date, payment_method, transaction_reference, created_at')
      .single();

    if (txErr || !tx) throw txErr ?? new AppError(500, 'GST_PAYMENT_FAILED', 'Unable to record GST payment.');

    const newPaid = fromPaise(toPaise(Number(gst.gst_paid_amount ?? 0)) + amtPaise);
    const newStatus = deriveGstStatus(true, Number(gst.gst_amount ?? 0), newPaid);

    const { data: updatedGst, error: updErr } = await supabase
      .from('gst_records')
      .update({
        gst_paid_amount: newPaid,
        gst_status: newStatus,
        updated_by: req.authUser!.id,
      })
      .eq('id', gst.id)
      .select('id, gst_amount, gst_paid_amount, gst_outstanding, gst_status')
      .single();

    if (updErr) throw updErr;

    await writeAuditLog({
      actor: req.authUser!,
      action: 'GST_PAYMENT_RECORDED',
      entityType: 'gst_transaction',
      entityId: tx.id as string,
      newValues: { bookingId, amount: safeAmount, newPaid, newStatus },
    });

    res.status(201).json({ transaction: tx, gst: updatedGst });
  })
);
