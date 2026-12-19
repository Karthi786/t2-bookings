import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { sanitizeDownloadFilename } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import {
  buildInvoicePdfBuffer,
  buildReceiptPdfBuffer,
  type PaymentReceiptSnapshot,
} from '../lib/exportUtils';
import { getIstTodayIso } from '../lib/bookingHelpers';
import { requireAuth } from '../middleware/auth';
import { parseUuidParam } from '../middleware/validate';
import { computePaymentSummary } from '../services/paymentService';

export const receiptsRouter = Router();

receiptsRouter.use(requireAuth);

receiptsRouter.get(
  '/booking/:bookingId',
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.bookingId, 'booking ID');
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('receipts')
      .select('id, receipt_number, booking_id, payment_id, print_count, generated_at, generator:generated_by (full_name)')
      .eq('booking_id', bookingId)
      .order('generated_at', { ascending: false });

    if (error) throw error;

    res.json({
      receipts: (data ?? []).map((r) => {
        const gen = Array.isArray(r.generator) ? r.generator[0] : r.generator;
        return {
          id: r.id,
          receiptNumber: r.receipt_number,
          bookingId: r.booking_id,
          paymentId: r.payment_id,
          printCount: r.print_count,
          generatedAt: r.generated_at,
          generatedByName: gen?.full_name ?? '',
        };
      }),
    });
  })
);

/**
 * Generates (or reuses) a payment receipt record linked to a specific payment and returns its metadata.
 */
receiptsRouter.post(
  '/payment/:paymentId',
  asyncHandler(async (req, res) => {
    const paymentId = parseUuidParam(req.params.paymentId, 'payment ID');
    const supabase = getSupabaseAdmin();

    // Check if receipt already exists for this payment
    const { data: existing } = await supabase
      .from('receipts')
      .select('id, receipt_number, booking_id, payment_id, print_count, generated_at')
      .eq('payment_id', paymentId)
      .maybeSingle();

    if (existing) {
      res.json({
        receipt: {
          id: existing.id,
          receiptNumber: existing.receipt_number,
          bookingId: existing.booking_id,
          paymentId: existing.payment_id,
          printCount: existing.print_count,
          generatedAt: existing.generated_at,
        },
        reused: true,
      });
      return;
    }

    const { data: payment, error: payErr } = await supabase
      .from('payments')
      .select('id, booking_id, payment_type, amount, payment_date, payment_method, transaction_reference, notes, is_voided')
      .eq('id', paymentId)
      .single();

    if (payErr || !payment) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
    }
    if (payment.is_voided) {
      throw new AppError(400, 'PAYMENT_VOIDED', 'Cannot issue a receipt for a voided payment.');
    }

    const { data: booking, error: bookErr } = await supabase
      .from('bookings')
      .select(
        `
        id, booking_code, package_name_snapshot, destination_snapshot,
        category_name_snapshot, travel_start_snapshot, travel_end_snapshot,
        final_agreed_amount,
        customers:customer_id (full_name, primary_mobile, whatsapp_number),
        payments (id, amount, payment_type, payment_date, payment_method, transaction_reference, is_voided),
        gst_records (gst_applicable, gst_percentage, gst_amount, gst_paid_amount, gst_outstanding, gstin, gst_invoice_ref, gst_status)
        `
      )
      .eq('id', payment.booking_id)
      .single();

    if (bookErr || !booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    const cust = Array.isArray(booking.customers) ? booking.customers[0] : booking.customers;
    const allPayments = (Array.isArray(booking.payments) ? booking.payments : []).filter((p) => !p.is_voided);
    const gst = Array.isArray(booking.gst_records) ? booking.gst_records[0] : booking.gst_records;
    const summary = computePaymentSummary(Number(booking.final_agreed_amount ?? 0), allPayments);

    const travelDates =
      booking.travel_start_snapshot && booking.travel_end_snapshot
        ? `${booking.travel_start_snapshot} to ${booking.travel_end_snapshot}`
        : booking.travel_start_snapshot ?? '—';

    const snapshot: Omit<PaymentReceiptSnapshot, 'receiptNumber'> = {
      bookingCode: booking.booking_code as string,
      customerName: (cust?.full_name as string | null) ?? '',
      customerPhone: (cust?.primary_mobile as string | null) || (cust?.whatsapp_number as string | null) || '',
      destination: (booking.destination_snapshot as string | null) ?? '',
      packageName: (booking.package_name_snapshot as string | null) ?? '',
      categoryName: (booking.category_name_snapshot as string | null) ?? '',
      travelDates,
      paymentType: String(payment.payment_type),
      paymentAmount: Number(payment.amount),
      paymentDate: String(payment.payment_date),
      paymentMethod: String(payment.payment_method),
      transactionReference: String(payment.transaction_reference ?? ''),
      paymentNotes: String(payment.notes ?? ''),
      totalPackageAmount: Number(booking.final_agreed_amount ?? 0),
      totalReceived: summary.netReceived,
      outstandingBalance: summary.outstandingBalance,
      previousPayments: allPayments
        .slice()
        .sort((x, y) => String(x.payment_date).localeCompare(String(y.payment_date)))
        .map((p) => ({
          date: String(p.payment_date),
          type: String(p.payment_type),
          method: String(p.payment_method),
          reference: String(p.transaction_reference ?? ''),
          amount: Number(p.amount),
        })),
      gst: gst
        ? {
            applicable: Boolean(gst.gst_applicable),
            percentage: Number(gst.gst_percentage ?? 0),
            amount: Number(gst.gst_amount ?? 0),
            paid: Number(gst.gst_paid_amount ?? 0),
            outstanding: Number(gst.gst_outstanding ?? 0),
            gstin: String(gst.gstin ?? ''),
            invoiceRef: String(gst.gst_invoice_ref ?? ''),
            status: String(gst.gst_status ?? 'not_applicable'),
          }
        : null,
      generatedAt: new Date().toISOString().slice(0, 10),
      generatedByName: req.authUser!.fullName,
    };

    const { data: created, error: createErr } = await supabase
      .from('receipts')
      .insert({
        booking_id: booking.id,
        payment_id: payment.id,
        snapshot_json: snapshot,
        generated_by: req.authUser!.id,
      })
      .select('id, receipt_number, booking_id, payment_id, print_count, generated_at')
      .single();

    if (createErr || !created) {
      throw createErr ?? new AppError(500, 'RECEIPT_CREATE_FAILED', 'Unable to generate receipt.');
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: 'RECEIPT_GENERATED',
      entityType: 'receipt',
      entityId: created.id as string,
      newValues: {
        receiptNumber: created.receipt_number,
        bookingId: booking.id,
        paymentId: payment.id,
        amount: Number(payment.amount),
      },
    });

    res.status(201).json({
      receipt: {
        id: created.id,
        receiptNumber: created.receipt_number,
        bookingId: created.booking_id,
        paymentId: created.payment_id,
        printCount: created.print_count,
        generatedAt: created.generated_at,
      },
      reused: false,
    });
  })
);

/**
 * Generates and streams a professional Booking Invoice PDF containing full customer,
 * package, pricing, payment history, and balance details.
 */
receiptsRouter.get(
  '/booking/:bookingId/invoice-pdf',
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.bookingId, 'booking ID');
    const supabase = getSupabaseAdmin();

    const { data: b, error } = await supabase
      .from('bookings')
      .select(
        `
        id, booking_code, package_name_snapshot, destination_snapshot,
        category_name_snapshot, pricing_unit_snapshot, list_price_snapshot,
        travel_start_snapshot, travel_end_snapshot, duration_days_snapshot,
        duration_nights_snapshot, customer_type, number_of_persons,
        package_amount, discount_amount, final_agreed_amount,
        booking_notes, booking_date,
        customers:customer_id (customer_code, full_name, primary_mobile, whatsapp_number, email, description),
        payments (id, payment_type, amount, payment_date, payment_method, transaction_reference, is_voided)
        `
      )
      .eq('id', bookingId)
      .single();

    if (error || !b) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    const cust = Array.isArray(b.customers) ? b.customers[0] : b.customers;
    const payRows = (Array.isArray(b.payments) ? b.payments : [])
      .filter((p) => !p.is_voided)
      .slice()
      .sort((x, y) => String(x.payment_date).localeCompare(String(y.payment_date)));

    const summary = computePaymentSummary(Number(b.final_agreed_amount ?? 0), payRows);
    const pax = Math.max(1, Number(b.number_of_persons ?? 1));
    const pkgAmount = Number(b.package_amount ?? b.final_agreed_amount ?? 0);
    const unitPrice =
      b.list_price_snapshot !== null && b.list_price_snapshot !== undefined
        ? Number(b.list_price_snapshot)
        : pax > 0
          ? Number((pkgAmount / pax).toFixed(2))
          : pkgAmount;

    const travelDates =
      b.travel_start_snapshot && b.travel_end_snapshot
        ? `${b.travel_start_snapshot} to ${b.travel_end_snapshot}`
        : b.travel_start_snapshot ?? 'To be confirmed';

    const durationLabel =
      b.duration_days_snapshot || b.duration_nights_snapshot
        ? `${b.duration_days_snapshot ?? 0} Days / ${b.duration_nights_snapshot ?? 0} Nights`
        : '—';

    const pdfBuffer = await buildInvoicePdfBuffer({
      invoiceNumber: `INV-${b.booking_code}`,
      bookingCode: String(b.booking_code),
      issueDate: getIstTodayIso(),
      customerCode: String(cust?.customer_code ?? ''),
      customerName: String(cust?.full_name ?? ''),
      customerPhone: String(cust?.primary_mobile || cust?.whatsapp_number || ''),
      customerEmail: String(cust?.email ?? ''),
      customerType: String(b.customer_type ?? 'solo'),
      numberOfPersons: pax,
      packageName: String(b.package_name_snapshot ?? ''),
      destination: String(b.destination_snapshot ?? ''),
      categoryName: String(b.category_name_snapshot ?? ''),
      pricingUnit: String(b.pricing_unit_snapshot ?? ''),
      durationLabel,
      travelDates,
      unitPrice,
      packageAmount: pkgAmount,
      discountAmount: Number(b.discount_amount ?? 0),
      finalAgreedAmount: Number(b.final_agreed_amount ?? 0),
      totalReceived: summary.netReceived,
      outstandingBalance: summary.outstandingBalance,
      paymentStatus: summary.paymentStatus,
      description: String(b.booking_notes || cust?.description || ''),
      payments: payRows.map((p) => ({
        date: String(p.payment_date),
        type: String(p.payment_type),
        method: String(p.payment_method),
        reference: String(p.transaction_reference ?? ''),
        amount: Number(p.amount),
      })),
    });

    await writeAuditLog({
      actor: req.authUser!,
      action: 'INVOICE_PDF_DOWNLOADED',
      entityType: 'booking',
      entityId: bookingId,
      metadata: { bookingCode: b.booking_code },
    });

    const filename = sanitizeDownloadFilename(`T2-Invoice-${b.booking_code}.pdf`);
    const inline = req.query.inline === 'true';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${filename}"`
    );
    res.send(pdfBuffer);
  })
);

receiptsRouter.get(
  '/:id/pdf',
  asyncHandler(async (req, res) => {
    const receiptId = parseUuidParam(req.params.id, 'receipt ID');
    const supabase = getSupabaseAdmin();

    const { data: r, error } = await supabase
      .from('receipts')
      .select('id, receipt_number, print_count, snapshot_json')
      .eq('id', receiptId)
      .single();

    if (error || !r) {
      throw new AppError(404, 'RECEIPT_NOT_FOUND', 'Receipt not found.');
    }

    const snap = r.snapshot_json as Omit<PaymentReceiptSnapshot, 'receiptNumber'>;
    const pdfBuffer = await buildReceiptPdfBuffer({
      ...snap,
      receiptNumber: r.receipt_number as string,
    });

    // Increment print count best-effort
    await supabase
      .from('receipts')
      .update({ print_count: Number(r.print_count ?? 0) + 1 })
      .eq('id', receiptId);

    const filename = sanitizeDownloadFilename(`T2-Receipt-${r.receipt_number}.pdf`);
    const inline = req.query.inline === 'true';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${filename}"`
    );
    res.send(pdfBuffer);
  })
);
