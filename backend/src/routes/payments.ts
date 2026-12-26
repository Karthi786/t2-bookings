import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { fromPaise, toPaise } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import { invalidateDashboardCache } from '../lib/cache';
import { requireAuth, requireRole } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import { createPaymentSchema, voidPaymentSchema } from '../validators/schemas';
import { computePaymentSummary } from '../services/paymentService';

export const paymentsRouter = Router();

paymentsRouter.use(requireAuth);

paymentsRouter.get(
  '/booking/:bookingId',
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.bookingId, 'booking ID');
    const supabase = getSupabaseAdmin();

    const [{ data: booking, error: bookErr }, { data: payments, error: payErr }] = await Promise.all([
      supabase
        .from('bookings')
        .select('id, booking_code, final_agreed_amount')
        .eq('id', bookingId)
        .single(),
      supabase
        .from('payments')
        .select(
          `
          id, payment_type, amount, payment_date, payment_method,
          transaction_reference, notes, is_voided, void_reason, voided_at, created_at,
          recorder:recorded_by (id, full_name),
          voider:voided_by (id, full_name)
          `
        )
        .eq('booking_id', bookingId)
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (bookErr || !booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    if (payErr) throw payErr;

    const summary = computePaymentSummary(Number(booking.final_agreed_amount ?? 0), payments ?? []);

    res.json({
      bookingId: booking.id,
      bookingCode: booking.booking_code,
      finalAgreedAmount: Number(booking.final_agreed_amount ?? 0),
      summary,
      payments: (payments ?? []).map((p) => {
        const rec = Array.isArray(p.recorder) ? p.recorder[0] : p.recorder;
        const voi = Array.isArray(p.voider) ? p.voider[0] : p.voider;
        return {
          id: p.id,
          paymentType: p.payment_type,
          amount: Number(p.amount),
          paymentDate: p.payment_date,
          paymentMethod: p.payment_method,
          transactionReference: p.transaction_reference,
          notes: p.notes,
          isVoided: Boolean(p.is_voided),
          voidReason: p.void_reason,
          voidedAt: p.voided_at,
          voidedByName: voi?.full_name ?? '',
          recordedByName: rec?.full_name ?? '',
          createdAt: p.created_at,
        };
      }),
    });
  })
);

/**
 * Adds a separate payment transaction row (never overwrites previous rows).
 * Prevents payments exceeding outstanding balance unless authorized as an
 * audited refund/adjustment by Manager or Owner.
 */
paymentsRouter.post(
  '/',
  validateBody(createPaymentSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      bookingId: string;
      paymentType: 'advance' | 'installment' | 'final' | 'refund' | 'adjustment';
      amount: number;
      paymentDate: string;
      paymentMethod: 'upi' | 'bank_transfer' | 'cash' | 'card' | 'other';
      transactionReference: string;
      notes: string;
      allowOverpaymentAdjustment: boolean;
    };

    const supabase = getSupabaseAdmin();

    // Only Manager/Owner can record refunds or adjustments
    if (
      (body.paymentType === 'refund' || body.paymentType === 'adjustment' || body.allowOverpaymentAdjustment) &&
      req.authUser!.role === 'team'
    ) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only Managers or the Owner may record refunds, adjustments, or overpayment overrides.'
      );
    }

    const [{ data: booking, error: bookErr }, { data: existingPayments, error: payErr }] = await Promise.all([
      supabase
        .from('bookings')
        .select('id, booking_code, final_agreed_amount')
        .eq('id', body.bookingId)
        .single(),
      supabase
        .from('payments')
        .select('amount, payment_type, is_voided')
        .eq('booking_id', body.bookingId),
    ]);

    if (bookErr || !booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    if (payErr) throw payErr;

    const prevSummary = computePaymentSummary(
      Number(booking.final_agreed_amount ?? 0),
      existingPayments ?? []
    );

    const amountPaise = toPaise(body.amount);
    if (body.paymentType === 'refund') {
      if (amountPaise > toPaise(prevSummary.netReceived)) {
        throw new AppError(
          400,
          'REFUND_EXCEEDS_RECEIVED',
          `Refund amount cannot exceed total net received (₹${prevSummary.netReceived.toFixed(2)}).`
        );
      }
    } else if (!body.allowOverpaymentAdjustment && body.paymentType !== 'adjustment') {
      if (amountPaise > toPaise(prevSummary.outstandingBalance)) {
        throw new AppError(
          400,
          'PAYMENT_EXCEEDS_BALANCE',
          `Payment exceeds the outstanding balance of ₹${prevSummary.outstandingBalance.toFixed(2)}. Use an authorized adjustment if required.`
        );
      }
    }

    const safeAmount = fromPaise(amountPaise);

    const { data: inserted, error: insErr } = await supabase
      .from('payments')
      .insert({
        booking_id: body.bookingId,
        payment_type: body.paymentType,
        amount: safeAmount,
        payment_date: body.paymentDate,
        payment_method: body.paymentMethod,
        transaction_reference: body.transactionReference,
        notes: body.notes,
        recorded_by: req.authUser!.id,
      })
      .select('id, booking_id, payment_type, amount, payment_date, payment_method, transaction_reference, notes, created_at')
      .single();

    if (insErr || !inserted) {
      throw insErr ?? new AppError(500, 'PAYMENT_CREATE_FAILED', 'Unable to record payment.');
    }

    const updatedSummary = computePaymentSummary(Number(booking.final_agreed_amount ?? 0), [
      ...(existingPayments ?? []),
      { amount: safeAmount, payment_type: body.paymentType, is_voided: false },
    ]);

    await writeAuditLog({
      actor: req.authUser!,
      action:
        body.paymentType === 'refund'
          ? 'PAYMENT_REFUND_RECORDED'
          : body.allowOverpaymentAdjustment
            ? 'PAYMENT_OVERPAYMENT_ADJUSTMENT'
            : 'PAYMENT_RECORDED',
      entityType: 'payment',
      entityId: inserted.id as string,
      newValues: {
        bookingId: body.bookingId,
        bookingCode: booking.booking_code,
        paymentType: body.paymentType,
        amount: safeAmount,
        paymentDate: body.paymentDate,
        paymentMethod: body.paymentMethod,
        transactionReference: body.transactionReference,
        previousTotalReceived: prevSummary.netReceived,
        updatedTotalReceived: updatedSummary.netReceived,
        updatedOutstanding: updatedSummary.outstandingBalance,
      },
    });

    await invalidateDashboardCache();

    res.status(201).json({
      payment: {
        id: inserted.id,
        bookingId: inserted.booking_id,
        paymentType: inserted.payment_type,
        amount: Number(inserted.amount),
        paymentDate: inserted.payment_date,
        paymentMethod: inserted.payment_method,
        transactionReference: inserted.transaction_reference,
        notes: inserted.notes,
        createdAt: inserted.created_at,
      },
      previousSummary: prevSummary,
      summary: updatedSummary,
    });
  })
);

/**
 * Voids a payment record with an audited reason instead of deleting or overwriting it.
 * Restricted to Manager and Owner roles.
 */
paymentsRouter.post(
  '/:id/void',
  requireRole('owner', 'manager'),
  validateBody(voidPaymentSchema),
  asyncHandler(async (req, res) => {
    const paymentId = parseUuidParam(req.params.id, 'payment ID');
    const { voidReason } = req.body as { voidReason: string };
    const supabase = getSupabaseAdmin();

    const { data: existing, error: findErr } = await supabase
      .from('payments')
      .select('id, booking_id, amount, payment_type, payment_method, transaction_reference, is_voided')
      .eq('id', paymentId)
      .single();

    if (findErr || !existing) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found.');
    }
    if (existing.is_voided) {
      throw new AppError(409, 'ALREADY_VOIDED', 'This payment has already been voided.');
    }

    const now = new Date().toISOString();
    const { data: voided, error: updErr } = await supabase
      .from('payments')
      .update({
        is_voided: true,
        void_reason: voidReason,
        voided_by: req.authUser!.id,
        voided_at: now,
      })
      .eq('id', paymentId)
      .eq('is_voided', false)
      .select('id, booking_id, is_voided, void_reason, voided_at')
      .single();

    if (updErr || !voided) {
      throw updErr ?? new AppError(409, 'VOID_FAILED', 'Unable to void payment.');
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PAYMENT_VOIDED',
      entityType: 'payment',
      entityId: paymentId,
      oldValues: existing,
      newValues: { is_voided: true, void_reason: voidReason, voided_at: now },
    });

    await invalidateDashboardCache();

    res.json({ payment: voided });
  })
);
