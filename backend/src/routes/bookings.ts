import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { fromPaise, toPaise } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import { invalidateDashboardCache } from '../lib/cache';
import { requireAuth } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import { updateBookingSchema } from '../validators/schemas';
import { computePaymentSummary } from '../services/paymentService';
import {
  resolveAttendance,
  setAttendanceInNotes,
  stripAttendanceTag,
} from '../lib/bookingHelpers';

export const bookingsRouter = Router();

bookingsRouter.use(requireAuth);

bookingsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.id, 'booking ID');
    const supabase = getSupabaseAdmin();

    const { data: b, error } = await supabase
      .from('bookings')
      .select(
        `
        id, booking_code, customer_id, package_id, category_id, departure_id,
        package_name_snapshot, destination_snapshot, category_name_snapshot,
        pricing_unit_snapshot, list_price_snapshot, travel_start_snapshot,
        travel_end_snapshot, duration_days_snapshot, duration_nights_snapshot,
        customer_type, number_of_persons, package_amount, discount_amount,
        final_agreed_amount, price_overridden, price_override_reason,
        booking_date, booking_status, program_status, assigned_employee_id,
        booking_notes, internal_notes, special_requirements, customer_source,
        payment_qr_shared, created_at, updated_at,
        customers:customer_id (
          id, customer_code, full_name, primary_mobile, whatsapp_number, email,
          alternate_mobile, customer_source
        ),
        assignee:assigned_employee_id (id, full_name, role),
        payments (
          id, payment_type, amount, payment_date, payment_method,
          transaction_reference, notes, is_voided, void_reason, voided_at,
          created_at,
          recorder:recorded_by (id, full_name),
          voider:voided_by (id, full_name)
        ),
        gst_records (
          id, gst_applicable, gst_percentage, gst_amount, gst_paid_amount,
          gst_outstanding, gstin, gst_invoice_ref, gst_status, notes, updated_at
        ),
        receipts (
          id, receipt_number, payment_id, print_count, generated_at,
          generator:generated_by (id, full_name)
        ),
        communication_logs (
          id, payment_id, channel, message_type, recipient_phone,
          message_body, status, idempotency_key, sent_at, created_at,
          sender:sent_by (id, full_name)
        )
        `
      )
      .eq('id', bookingId)
      .single();

    if (error || !b) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    const cust = Array.isArray(b.customers) ? b.customers[0] : b.customers;
    const assignee = Array.isArray(b.assignee) ? b.assignee[0] : b.assignee;
    const payRows = Array.isArray(b.payments) ? b.payments : [];
    const gst = Array.isArray(b.gst_records) ? b.gst_records[0] : b.gst_records;
    const receipts = Array.isArray(b.receipts) ? b.receipts : [];
    const commLogs = Array.isArray(b.communication_logs) ? b.communication_logs : [];

    const paymentSummary = computePaymentSummary(Number(b.final_agreed_amount ?? 0), payRows);
    const { attendance, attendanceManual } = resolveAttendance(
      b.internal_notes as string | null,
      b.travel_start_snapshot as string | null
    );

    // Fetch GST transactions separately if gst record exists
    let gstTransactions: Array<Record<string, unknown>> = [];
    if (gst?.id) {
      const { data: gtx } = await supabase
        .from('gst_transactions')
        .select(
          'id, amount, payment_date, payment_method, transaction_reference, notes, is_voided, void_reason, created_at, recorder:recorded_by (id, full_name)'
        )
        .eq('gst_record_id', gst.id)
        .order('payment_date', { ascending: false });
      gstTransactions = (gtx ?? []).map((t) => {
        const rec = Array.isArray(t.recorder) ? t.recorder[0] : t.recorder;
        return {
          id: t.id,
          amount: Number(t.amount),
          paymentDate: t.payment_date,
          paymentMethod: t.payment_method,
          transactionReference: t.transaction_reference,
          notes: t.notes,
          isVoided: Boolean(t.is_voided),
          voidReason: t.void_reason,
          recordedByName: rec?.full_name ?? '',
          createdAt: t.created_at,
        };
      });
    }

    res.json({
      booking: {
        id: b.id,
        bookingCode: b.booking_code,
        customerId: b.customer_id,
        customer: cust
          ? {
              id: cust.id,
              customerCode: cust.customer_code,
              fullName: cust.full_name ?? '',
              primaryMobile: cust.primary_mobile ?? '',
              whatsappNumber: cust.whatsapp_number ?? '',
              email: cust.email ?? '',
              alternateMobile: cust.alternate_mobile ?? '',
              customerSource: cust.customer_source,
            }
          : null,
        packageId: b.package_id,
        categoryId: b.category_id,
        departureId: b.departure_id,
        packageName: b.package_name_snapshot ?? '',
        destination: b.destination_snapshot ?? '',
        categoryName: b.category_name_snapshot ?? '',
        pricingUnit: b.pricing_unit_snapshot,
        listPrice: b.list_price_snapshot !== null ? Number(b.list_price_snapshot) : null,
        travelStart: b.travel_start_snapshot,
        travelEnd: b.travel_end_snapshot,
        durationDays: b.duration_days_snapshot,
        durationNights: b.duration_nights_snapshot,
        customerType: b.customer_type,
        numberOfPersons: b.number_of_persons,
        packageAmount: Number(b.package_amount ?? 0),
        discountAmount: Number(b.discount_amount ?? 0),
        finalAgreedAmount: Number(b.final_agreed_amount ?? 0),
        priceOverridden: Boolean(b.price_overridden),
        priceOverrideReason: b.price_override_reason,
        bookingDate: b.booking_date,
        bookingStatus: b.booking_status,
        programStatus: b.program_status,
        attendance,
        attendanceManual,
        assignedEmployeeId: b.assigned_employee_id,
        assignedEmployeeName: assignee?.full_name ?? '',
        bookingNotes: b.booking_notes,
        internalNotes: stripAttendanceTag(b.internal_notes as string | null),
        specialRequirements: b.special_requirements,
        customerSource: b.customer_source,
        paymentQrShared: b.payment_qr_shared,
        createdAt: b.created_at,
        updatedAt: b.updated_at,
        paymentSummary,
        payments: payRows
          .slice()
          .sort((x, y) => String(y.payment_date).localeCompare(String(x.payment_date)))
          .map((p) => {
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
        gst: gst
          ? {
              id: gst.id,
              gstApplicable: Boolean(gst.gst_applicable),
              gstPercentage: Number(gst.gst_percentage ?? 0),
              gstAmount: Number(gst.gst_amount ?? 0),
              gstPaidAmount: Number(gst.gst_paid_amount ?? 0),
              gstOutstanding: Number(gst.gst_outstanding ?? 0),
              gstin: gst.gstin,
              gstInvoiceRef: gst.gst_invoice_ref,
              gstStatus: gst.gst_status,
              notes: gst.notes,
              updatedAt: gst.updated_at,
              transactions: gstTransactions,
            }
          : null,
        receipts: receipts.map((r) => {
          const gen = Array.isArray(r.generator) ? r.generator[0] : r.generator;
          return {
            id: r.id,
            receiptNumber: r.receipt_number,
            paymentId: r.payment_id,
            printCount: r.print_count,
            generatedAt: r.generated_at,
            generatedByName: gen?.full_name ?? '',
          };
        }),
        communicationLogs: commLogs
          .slice()
          .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))
          .map((l) => {
            const sen = Array.isArray(l.sender) ? l.sender[0] : l.sender;
            return {
              id: l.id,
              paymentId: l.payment_id,
              channel: l.channel,
              messageType: l.message_type,
              recipientPhone: l.recipient_phone,
              messageBody: l.message_body,
              status: l.status,
              idempotencyKey: l.idempotency_key,
              sentAt: l.sent_at,
              sentByName: sen?.full_name ?? '',
              createdAt: l.created_at,
            };
          }),
      },
    });
  })
);

bookingsRouter.patch(
  '/:id',
  validateBody(updateBookingSchema),
  asyncHandler(async (req, res) => {
    const bookingId = parseUuidParam(req.params.id, 'booking ID');
    const body = req.body as Record<string, unknown>;
    const supabase = getSupabaseAdmin();

    const { data: existing, error: findErr } = await supabase
      .from('bookings')
      .select(
        'id, package_amount, discount_amount, final_agreed_amount, list_price_snapshot, booking_status, program_status, internal_notes'
      )
      .eq('id', bookingId)
      .single();

    if (findErr || !existing) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    if (body.assignedEmployeeId) {
      const { data: emp } = await supabase
        .from('profiles')
        .select('id')
        .eq('id', body.assignedEmployeeId)
        .eq('is_active', true)
        .maybeSingle();
      if (!emp) {
        throw new AppError(400, 'EMPLOYEE_NOT_FOUND', 'Assigned employee not found or inactive.');
      }
    }

    const updates: Record<string, unknown> = { updated_by: req.authUser!.id };
    const map: Record<string, string> = {
      customerType: 'customer_type',
      numberOfPersons: 'number_of_persons',
      bookingStatus: 'booking_status',
      programStatus: 'program_status',
      assignedEmployeeId: 'assigned_employee_id',
      bookingNotes: 'booking_notes',
      internalNotes: 'internal_notes',
      specialRequirements: 'special_requirements',
      customerSource: 'customer_source',
      paymentQrShared: 'payment_qr_shared',
      priceOverrideReason: 'price_override_reason',
    };
    for (const [k, col] of Object.entries(map)) {
      if (body[k] !== undefined) updates[col] = body[k];
    }

    if (body.attendance === 'present' || body.attendance === 'absent') {
      const baseNotes =
        typeof body.internalNotes === 'string'
          ? body.internalNotes
          : (existing.internal_notes as string | null);
      updates.internal_notes = setAttendanceInNotes(baseNotes, body.attendance);
    }

    let priceChanged = false;
    if (
      body.packageAmount !== undefined ||
      body.discountAmount !== undefined ||
      body.finalAgreedAmount !== undefined
    ) {
      const nextPkg =
        body.packageAmount !== undefined
          ? fromPaise(toPaise(Number(body.packageAmount)))
          : Number(existing.package_amount);
      const nextDisc =
        body.discountAmount !== undefined
          ? fromPaise(toPaise(Number(body.discountAmount)))
          : Number(existing.discount_amount);
      const computedNet = fromPaise(Math.max(0, toPaise(nextPkg) - toPaise(nextDisc)));
      const nextFinal =
        body.finalAgreedAmount !== undefined
          ? fromPaise(toPaise(Number(body.finalAgreedAmount)))
          : computedNet;

      updates.package_amount = nextPkg;
      updates.discount_amount = nextDisc;
      updates.final_agreed_amount = nextFinal;
      const listPrice = existing.list_price_snapshot !== null ? Number(existing.list_price_snapshot) : null;
      if (
        (listPrice !== null && toPaise(nextPkg) !== toPaise(listPrice)) ||
        toPaise(nextFinal) !== toPaise(computedNet)
      ) {
        updates.price_overridden = true;
      }
      priceChanged = true;
    }

    const { data: updated, error: updErr } = await supabase
      .from('bookings')
      .update(updates)
      .eq('id', bookingId)
      .select('id, booking_code, final_agreed_amount, booking_status, program_status, updated_at')
      .single();

    if (updErr || !updated) throw updErr ?? new AppError(500, 'UPDATE_FAILED', 'Unable to update booking.');

    await writeAuditLog({
      actor: req.authUser!,
      action: priceChanged ? 'BOOKING_PRICE_UPDATED' : 'BOOKING_UPDATED',
      entityType: 'booking',
      entityId: bookingId,
      oldValues: existing,
      newValues: updates,
    });

    await invalidateDashboardCache();

    res.json({ booking: updated });
  })
);
