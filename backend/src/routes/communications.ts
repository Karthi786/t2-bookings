import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { buildSafeWhatsAppUrl } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import { requireAuth } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import { logCommunicationSchema } from '../validators/schemas';
import { computePaymentSummary } from '../services/paymentService';

export const communicationsRouter = Router();

communicationsRouter.use(requireAuth);

function formatInr(n: number): string {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Prepares prefilled WhatsApp messages for a booking (booking confirmation,
 * additional payment confirmation, full payment confirmation).
 */
communicationsRouter.get(
  '/booking/:bookingId/templates',
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.bookingId, 'booking ID');
    const supabase = getSupabaseAdmin();

    const { data: b, error } = await supabase
      .from('bookings')
      .select(
        `
        id, booking_code, package_name_snapshot, destination_snapshot,
        category_name_snapshot, travel_start_snapshot, travel_end_snapshot,
        number_of_persons, final_agreed_amount,
        customers:customer_id (full_name, whatsapp_number, primary_mobile),
        payments (id, amount, payment_type, payment_date, is_voided),
        communication_logs (id, message_type, payment_id, status, sent_at, idempotency_key)
        `
      )
      .eq('id', bookingId)
      .single();

    if (error || !b) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    const cust = Array.isArray(b.customers) ? b.customers[0] : b.customers;
    const payRows = (Array.isArray(b.payments) ? b.payments : []).filter((p) => !p.is_voided);
    const commLogs = Array.isArray(b.communication_logs) ? b.communication_logs : [];
    const summary = computePaymentSummary(Number(b.final_agreed_amount ?? 0), payRows);

    const customerName = (cust?.full_name as string | null) || 'Customer';
    const phone = (cust?.whatsapp_number as string | null) || (cust?.primary_mobile as string | null) || '';
    const travelDates =
      b.travel_start_snapshot && b.travel_end_snapshot
        ? `${b.travel_start_snapshot} to ${b.travel_end_snapshot}`
        : b.travel_start_snapshot ?? 'To be confirmed';

    const bookingConfirmationText = [
      `Dear ${customerName},`,
      '',
      `Thank you for booking with T2 Adventures! Here are your booking details:`,
      `Booking ID: ${b.booking_code}`,
      `Destination: ${b.destination_snapshot || '—'}`,
      `Package: ${b.package_name_snapshot || '—'}`,
      `Category: ${b.category_name_snapshot || '—'}`,
      `Travel Dates: ${travelDates}`,
      `Number of Persons: ${b.number_of_persons ?? '—'}`,
      `Package Amount: ${formatInr(Number(b.final_agreed_amount ?? 0))}`,
      `Advance / Received: ${formatInr(summary.netReceived)}`,
      `Outstanding Balance: ${formatInr(summary.outstandingBalance)}`,
      '',
      `Regards,`,
      `Team T2 Adventures`,
    ].join('\n');

    // Compute latest payment confirmation text
    const latestPayment = payRows
      .slice()
      .sort((x, y) => String(y.payment_date).localeCompare(String(x.payment_date)))[0];
    const latestAmount = latestPayment ? Number(latestPayment.amount) : 0;
    const prevReceived = Math.max(0, summary.netReceived - latestAmount);

    const paymentConfirmationText = latestPayment
      ? [
          `Dear ${customerName},`,
          '',
          `We have received your payment for Booking ID: ${b.booking_code}.`,
          `Payment Amount: ${formatInr(latestAmount)}`,
          `Previous Amount Received: ${formatInr(prevReceived)}`,
          `Updated Total Received: ${formatInr(summary.netReceived)}`,
          `Outstanding Balance: ${formatInr(summary.outstandingBalance)}`,
          '',
          `Thank you for choosing T2 Adventures!`,
          `Regards,`,
          `Team T2 Adventures`,
        ].join('\n')
      : null;

    const isFullyPaid =
      Number(b.final_agreed_amount ?? 0) > 0 && summary.outstandingBalance <= 0;

    const fullPaymentConfirmationText = isFullyPaid
      ? [
          `Dear ${customerName},`,
          '',
          `We are happy to inform you that your full package payment has been successfully received for Booking ID: ${b.booking_code} (${b.package_name_snapshot || b.destination_snapshot || 'T2 Adventures'}).`,
          `Total Paid: ${formatInr(summary.netReceived)}`,
          '',
          `Thank you for choosing T2 Adventures. We look forward to welcoming you on an unforgettable adventure!`,
          '',
          `Regards,`,
          `Team T2 Adventures`,
        ].join('\n')
      : null;

    const alreadySentKeys = new Set(commLogs.map((l) => l.idempotency_key).filter(Boolean));
    const bookingSentLog = commLogs.find((l) => l.message_type === 'booking_confirmation');
    const fullPaidSentLog = commLogs.find((l) => l.message_type === 'full_payment_confirmation');

    res.json({
      phone,
      paymentSummary: summary,
      templates: {
        bookingConfirmation: {
          messageType: 'booking_confirmation',
          messageBody: bookingConfirmationText,
          whatsappUrl: buildSafeWhatsAppUrl(phone, bookingConfirmationText),
          idempotencyKey: `booking-confirm:${bookingId}`,
          alreadySent: Boolean(bookingSentLog),
          lastSentAt: bookingSentLog?.sent_at ?? null,
        },
        paymentConfirmation: paymentConfirmationText && latestPayment
          ? {
              messageType: 'payment_confirmation',
              paymentId: latestPayment.id,
              messageBody: paymentConfirmationText,
              whatsappUrl: buildSafeWhatsAppUrl(phone, paymentConfirmationText),
              idempotencyKey: `payment-confirm:${latestPayment.id}`,
              alreadySent: alreadySentKeys.has(`payment-confirm:${latestPayment.id}`),
            }
          : null,
        fullPaymentConfirmation: fullPaymentConfirmationText
          ? {
              messageType: 'full_payment_confirmation',
              messageBody: fullPaymentConfirmationText,
              whatsappUrl: buildSafeWhatsAppUrl(phone, fullPaymentConfirmationText),
              idempotencyKey: `full-paid:${bookingId}`,
              alreadySent: Boolean(fullPaidSentLog),
              lastSentAt: fullPaidSentLog?.sent_at ?? null,
            }
          : null,
      },
      logs: commLogs,
    });
  })
);

/**
 * Marks a WhatsApp confirmation as sent and records the timestamp & actor.
 * Uses idempotency_key to prevent duplicate payment notifications.
 */
communicationsRouter.post(
  '/mark-sent',
  validateBody(logCommunicationSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      bookingId: string;
      paymentId?: string | null;
      messageType: 'booking_confirmation' | 'payment_confirmation' | 'full_payment_confirmation' | 'custom';
      recipientPhone: string;
      messageBody: string;
      idempotencyKey?: string;
    };

    const supabase = getSupabaseAdmin();

    if (body.idempotencyKey) {
      const { data: existing } = await supabase
        .from('communication_logs')
        .select('id, sent_at, status')
        .eq('idempotency_key', body.idempotencyKey)
        .maybeSingle();

      if (existing) {
        throw new AppError(
          409,
          'ALREADY_SENT',
          'This confirmation notification has already been marked as sent.'
        );
      }
    }

    const now = new Date().toISOString();
    const { data: inserted, error } = await supabase
      .from('communication_logs')
      .insert({
        booking_id: body.bookingId,
        payment_id: body.paymentId ?? null,
        channel: 'whatsapp',
        message_type: body.messageType,
        recipient_phone: body.recipientPhone,
        message_body: body.messageBody,
        status: 'sent',
        idempotency_key: body.idempotencyKey ?? null,
        sent_by: req.authUser!.id,
        sent_at: now,
      })
      .select('id, booking_id, payment_id, message_type, recipient_phone, status, sent_at')
      .single();

    if (error || !inserted) {
      if (error?.code === '23505') {
        throw new AppError(409, 'ALREADY_SENT', 'Duplicate confirmation notification prevented.');
      }
      throw error ?? new AppError(500, 'COMM_LOG_FAILED', 'Unable to record WhatsApp confirmation.');
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: 'WHATSAPP_CONFIRMATION_MARKED_SENT',
      entityType: 'communication_log',
      entityId: inserted.id as string,
      newValues: {
        bookingId: body.bookingId,
        paymentId: body.paymentId ?? null,
        messageType: body.messageType,
        sentAt: now,
      },
    });

    res.status(201).json({ log: inserted });
  })
);
