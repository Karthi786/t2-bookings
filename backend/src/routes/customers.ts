import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { escapePostgrestSearch, fromPaise, toPaise } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import { invalidateDashboardCache } from '../lib/cache';
import { requireAuth, requireRole } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import { createCustomerWithBookingSchema, updateCustomerSchema } from '../validators/schemas';
import { computePaymentSummary } from '../services/paymentService';
import { generateNextDailyBookingCode } from '../lib/bookingHelpers';
import { canAccessEnquiry } from '../lib/enquiryHelpers';

export const customersRouter = Router();

customersRouter.use(requireAuth);

customersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const page = Math.max(1, Math.min(500, Number(req.query.page) || 1));
    const pageSize = Math.max(1, Math.min(100, Number(req.query.pageSize) || 25));

    let query = supabase
      .from('customers')
      .select(
        `
        id, customer_code, full_name, primary_mobile, whatsapp_number, email,
        alternate_mobile, customer_type, customer_source, payment_qr_shared,
        created_at, updated_at,
        bookings (
          id, booking_code, destination_snapshot, package_name_snapshot,
          category_name_snapshot, travel_start_snapshot, travel_end_snapshot,
          number_of_persons, final_agreed_amount, booking_status, program_status,
          payments (amount, payment_type, is_voided)
        )
        `,
        { count: 'exact' }
      )
      .order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (search) {
      const safe = escapePostgrestSearch(search);
      if (safe) {
        query = query.or(
          `full_name.ilike.%${safe}%,primary_mobile.ilike.%${safe}%,whatsapp_number.ilike.%${safe}%,customer_code.ilike.%${safe}%,email.ilike.%${safe}%`
        );
      }
    }

    const { data, error, count } = await query;
    if (error) throw error;

    const customers = (data ?? []).map((c) => {
      const bookings = Array.isArray(c.bookings) ? c.bookings : [];
      let totalValuePaise = 0;
      let totalReceivedPaise = 0;
      let totalOutstandingPaise = 0;
      for (const b of bookings) {
        const payRows = Array.isArray(b.payments) ? b.payments : [];
        const ps = computePaymentSummary(Number(b.final_agreed_amount ?? 0), payRows);
        if (b.booking_status !== 'cancelled') {
          totalValuePaise += toPaise(Number(b.final_agreed_amount ?? 0));
          totalOutstandingPaise += toPaise(ps.outstandingBalance);
        }
        totalReceivedPaise += toPaise(ps.netReceived);
      }

      return {
        id: c.id,
        customerCode: c.customer_code,
        fullName: c.full_name ?? '',
        primaryMobile: c.primary_mobile ?? '',
        whatsappNumber: c.whatsapp_number ?? '',
        email: c.email ?? '',
        alternateMobile: c.alternate_mobile ?? '',
        customerType: c.customer_type,
        customerSource: c.customer_source,
        paymentQrShared: c.payment_qr_shared,
        bookingsCount: bookings.length,
        totalValue: fromPaise(totalValuePaise),
        totalReceived: fromPaise(totalReceivedPaise),
        totalOutstanding: fromPaise(totalOutstandingPaise),
        createdAt: c.created_at,
        updatedAt: c.updated_at,
      };
    });

    res.json({
      customers,
      total: count ?? customers.length,
      page,
      pageSize,
    });
  })
);

customersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const customerId = parseUuidParam(req.params.id, 'customer ID');
    const supabase = getSupabaseAdmin();

    const { data: c, error } = await supabase
      .from('customers')
      .select(
        `
        id, customer_code, full_name, primary_mobile, whatsapp_number, email,
        alternate_mobile, customer_type, description, internal_notes,
        special_requirements, customer_source, payment_qr_shared,
        created_at, updated_at,
        bookings (
          id, booking_code, package_id, category_id, departure_id,
          package_name_snapshot, destination_snapshot, category_name_snapshot,
          pricing_unit_snapshot, list_price_snapshot, travel_start_snapshot,
          travel_end_snapshot, duration_days_snapshot, duration_nights_snapshot,
          customer_type, number_of_persons, package_amount, discount_amount,
          final_agreed_amount, price_overridden, price_override_reason,
          booking_date, booking_status, program_status, assigned_employee_id,
          booking_notes, internal_notes, special_requirements, customer_source,
          payment_qr_shared, created_at,
          payments (
            id, payment_type, amount, payment_date, payment_method,
            transaction_reference, notes, is_voided, void_reason, created_at
          ),
          gst_records (
            id, gst_applicable, gst_percentage, gst_amount, gst_paid_amount,
            gst_outstanding, gstin, gst_invoice_ref, gst_status
          )
        )
        `
      )
      .eq('id', customerId)
      .single();

    if (error || !c) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    }

    const bookings = (Array.isArray(c.bookings) ? c.bookings : []).map((b) => {
      const payRows = Array.isArray(b.payments) ? b.payments : [];
      const ps = computePaymentSummary(Number(b.final_agreed_amount ?? 0), payRows);
      const gst = Array.isArray(b.gst_records) ? b.gst_records[0] : b.gst_records;
      return {
        id: b.id,
        bookingCode: b.booking_code,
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
        assignedEmployeeId: b.assigned_employee_id,
        bookingNotes: b.booking_notes,
        internalNotes: b.internal_notes,
        specialRequirements: b.special_requirements,
        customerSource: b.customer_source,
        paymentQrShared: b.payment_qr_shared,
        paymentSummary: ps,
        payments: payRows.map((p) => ({
          id: p.id,
          paymentType: p.payment_type,
          amount: Number(p.amount),
          paymentDate: p.payment_date,
          paymentMethod: p.payment_method,
          transactionReference: p.transaction_reference,
          notes: p.notes,
          isVoided: Boolean(p.is_voided),
          voidReason: p.void_reason,
          createdAt: p.created_at,
        })),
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
            }
          : null,
      };
    });

    res.json({
      customer: {
        id: c.id,
        customerCode: c.customer_code,
        fullName: c.full_name ?? '',
        primaryMobile: c.primary_mobile ?? '',
        whatsappNumber: c.whatsapp_number ?? '',
        email: c.email ?? '',
        alternateMobile: c.alternate_mobile ?? '',
        customerType: c.customer_type,
        description: c.description,
        internalNotes: c.internal_notes,
        specialRequirements: c.special_requirements,
        customerSource: c.customer_source,
        paymentQrShared: c.payment_qr_shared,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        bookings,
      },
    });
  })
);

/**
 * Registers a new customer (or attaches to existingCustomerId) + booking + optional initial payment.
 * All customer-entered fields are optional so incomplete drafts can be saved immediately.
 * Snapshots package, category, and departure details at booking time.
 */
customersRouter.post(
  '/register',
  validateBody(createCustomerWithBookingSchema),
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    const { customer, existingCustomerId, enquiryId, booking, initialPayment } = req.body as {
      customer: Record<string, unknown>;
      existingCustomerId?: string | null;
      enquiryId?: string | null;
      booking: {
        packageId?: string | null;
        categoryId?: string | null;
        categoryItems?: Array<{ categoryId: string; quantity: number }>;
        departureId?: string | null;
        customerType?: string | null;
        numberOfPersons?: number | null;
        packageAmount?: number;
        discountAmount?: number;
        finalAgreedAmount?: number;
        priceOverrideReason?: string | null;
        bookingStatus: 'draft' | 'enquiry' | 'confirmed' | 'cancelled';
        programStatus: 'upcoming' | 'in_progress' | 'completed';
        assignedEmployeeId?: string | null;
        bookingNotes?: string;
        internalNotes?: string;
        specialRequirements?: string;
        customerSource?: string | null;
        paymentQrShared?: boolean | null;
      };
      initialPayment?: {
        amount: number;
        paymentDate?: string;
        paymentMethod?: string;
        transactionReference?: string;
        notes?: string;
      } | null;
    };

    const warnings: string[] = [];

    // 0. If converting from an enquiry, verify existence, RBAC ownership, and not already converted
    let enquiryRecord: { id: string; enquiry_code: string; status: string; assigned_employee_id: string } | null = null;
    if (enquiryId) {
      const { data: enq, error: enqErr } = await supabase
        .from('enquiries')
        .select('id, enquiry_code, status, assigned_employee_id')
        .eq('id', enquiryId)
        .single();

      if (enqErr || !enq) {
        throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Linked enquiry was not found.');
      }
      if (!canAccessEnquiry(req.authUser!, enq as { assigned_employee_id: string | null })) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have permission to convert this enquiry.');
      }
      if (enq.status === 'converted') {
        throw new AppError(
          409,
          'ENQUIRY_ALREADY_CONVERTED',
          'This enquiry has already been converted to a booking.'
        );
      }
      enquiryRecord = enq as { id: string; enquiry_code: string; status: string; assigned_employee_id: string };
    }

    // 1. Validate & snapshot package, category, departure
    let pkgSnap: Record<string, unknown> = {};
    let listPrice: number | null = null;
    let pricingUnit: string | null = null;
    let primaryCategoryId: string | null = booking.categoryId ?? null;
    let multiCategoryTotalPaise: number | null = null;
    let categorySummaryLine = '';
    if (booking.packageId) {
      const { data: pkg, error: pkgErr } = await supabase
        .from('packages')
        .select('id, name, destination, duration_days, duration_nights, status')
        .eq('id', booking.packageId)
        .single();

      if (pkgErr || !pkg) {
        throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Selected package was not found.');
      }
      if (pkg.status === 'inactive') {
        throw new AppError(
          400,
          'PACKAGE_INACTIVE',
          'Inactive packages cannot receive new bookings.'
        );
      }

      pkgSnap = {
        package_name_snapshot: pkg.name,
        destination_snapshot: pkg.destination,
        duration_days_snapshot: pkg.duration_days,
        duration_nights_snapshot: pkg.duration_nights,
      };
    }

    // Merge duplicate categoryItems if multi-category breakdown is provided
    const mergedItems = new Map<string, number>();
    if (Array.isArray(booking.categoryItems) && booking.categoryItems.length > 0) {
      for (const item of booking.categoryItems) {
        if (!item || item.quantity <= 0) continue;
        mergedItems.set(item.categoryId, (mergedItems.get(item.categoryId) ?? 0) + item.quantity);
      }
    }

    if (mergedItems.size > 0) {
      const ids = Array.from(mergedItems.keys());
      const { data: cats, error: catsErr } = await supabase
        .from('package_categories')
        .select('id, package_id, name, pricing_unit, price')
        .in('id', ids);

      if (catsErr || !cats || cats.length !== ids.length) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', 'One or more selected categories were not found.');
      }

      const catMap = new Map(cats.map((c) => [String(c.id), c]));
      const totalPaxAllowed = Math.max(1, Number(booking.numberOfPersons ?? 1));
      let totalPaise = 0;
      let allocatedPax = 0;
      const parts: string[] = [];
      for (const [cid, qty] of mergedItems.entries()) {
        const cat = catMap.get(cid);
        if (!cat) {
          throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Selected category was not found.');
        }
        if (booking.packageId && cat.package_id !== booking.packageId) {
          throw new AppError(400, 'CATEGORY_MISMATCH', 'Category does not belong to the selected package.');
        }
        const unit = String(cat.pricing_unit);
        if (unit === 'per_couple') {
          allocatedPax += qty * 2;
        } else if (unit === 'per_person') {
          allocatedPax += qty;
        } else if (unit === 'per_vehicle') {
          // 1 vehicle covers up to 4 pax (e.g. for 3 pax, only 1 SUV is allowed)
          allocatedPax += qty * Math.min(totalPaxAllowed, 4);
        } else if (unit === 'fixed_group') {
          allocatedPax += qty * totalPaxAllowed;
        }
        const unitPaise = toPaise(Number(cat.price));
        totalPaise += unitPaise * qty;
        parts.push(`${cat.name} x${qty}`);
      }

      if (allocatedPax > totalPaxAllowed) {
        throw new AppError(
          400,
          'PAX_EXCEEDED',
          `Selected categories cover ${allocatedPax} pax, which exceeds total pax (${totalPaxAllowed}).`
        );
      }

      const firstCat = catMap.get(ids[0]!)!;
      primaryCategoryId = String(firstCat.id);
      listPrice = fromPaise(toPaise(Number(firstCat.price)));
      pricingUnit = String(firstCat.pricing_unit);
      multiCategoryTotalPaise = totalPaise;
      categorySummaryLine = parts.join(', ').slice(0, 120);
      pkgSnap.category_name_snapshot = categorySummaryLine;
      pkgSnap.pricing_unit_snapshot = firstCat.pricing_unit;
      pkgSnap.list_price_snapshot =
        mergedItems.size === 1 ? listPrice : fromPaise(totalPaise);
    } else if (booking.categoryId) {
      const { data: cat, error: catErr } = await supabase
        .from('package_categories')
        .select('id, package_id, name, pricing_unit, price')
        .eq('id', booking.categoryId)
        .single();

      if (catErr || !cat) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Selected package category was not found.');
      }
      if (booking.packageId && cat.package_id !== booking.packageId) {
        throw new AppError(400, 'CATEGORY_MISMATCH', 'Category does not belong to the selected package.');
      }
      listPrice = Number(cat.price);
      pricingUnit = String(cat.pricing_unit);
      pkgSnap.category_name_snapshot = cat.name;
      pkgSnap.pricing_unit_snapshot = cat.pricing_unit;
      pkgSnap.list_price_snapshot = listPrice;
    } else if (booking.packageId && booking.bookingStatus === 'confirmed') {
      throw new AppError(
        400,
        'CATEGORY_REQUIRED',
        'Please select at least one valid pricing category before confirming a booking.'
      );
    }

    if (booking.departureId) {
      const { data: dep, error: depErr } = await supabase
        .from('package_departures')
        .select('id, package_id, start_date, end_date, available_seats, status')
        .eq('id', booking.departureId)
        .single();

      if (depErr || !dep) {
        throw new AppError(404, 'DEPARTURE_NOT_FOUND', 'Selected departure date was not found.');
      }
      if (booking.packageId && dep.package_id !== booking.packageId) {
        throw new AppError(400, 'DEPARTURE_MISMATCH', 'Departure does not belong to the selected package.');
      }
      if (dep.status === 'closed' && booking.bookingStatus === 'confirmed') {
        throw new AppError(400, 'DEPARTURE_CLOSED', 'This departure slot is closed for new confirmed bookings.');
      }

      pkgSnap.travel_start_snapshot = dep.start_date;
      pkgSnap.travel_end_snapshot = dep.end_date;

      // Capacity warning when booking exceeds available seats
      if (dep.available_seats !== null && dep.available_seats !== undefined) {
        const { data: existingPax } = await supabase
          .from('bookings')
          .select('number_of_persons')
          .eq('departure_id', booking.departureId)
          .neq('booking_status', 'cancelled');
        const used = (existingPax ?? []).reduce((sum, r) => sum + Number(r.number_of_persons ?? 0), 0);
        const requested = Number(booking.numberOfPersons ?? 0);
        if (used + requested > Number(dep.available_seats)) {
          warnings.push(
            `Capacity warning: this booking brings departure passengers to ${used + requested}, exceeding available seats (${dep.available_seats}).`
          );
        }
      }
    }

    // 2. Validate assigned employee if provided
    if (booking.assignedEmployeeId) {
      const { data: emp } = await supabase
        .from('profiles')
        .select('id')
        .eq('id', booking.assignedEmployeeId)
        .eq('is_active', true)
        .maybeSingle();
      if (!emp) {
        throw new AppError(400, 'EMPLOYEE_NOT_FOUND', 'Assigned employee not found or inactive.');
      }
    }

    // 3. Create or verify existing customer
    let customerId: string;
    let customerCode: string;
    if (existingCustomerId) {
      const { data: existingCust, error: exErr } = await supabase
        .from('customers')
        .select('id, customer_code')
        .eq('id', existingCustomerId)
        .single();
      if (exErr || !existingCust) {
        throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Existing customer profile not found.');
      }
      customerId = existingCust.id as string;
      customerCode = existingCust.customer_code as string;
    } else {
      const { data: newCust, error: custErr } = await supabase
        .from('customers')
        .insert({
          full_name: customer.fullName ?? null,
          primary_mobile: customer.primaryMobile ?? null,
          whatsapp_number: customer.whatsappNumber ?? null,
          email: customer.email ?? null,
          alternate_mobile: customer.alternateMobile ?? null,
          customer_type: customer.customerType ?? booking.customerType ?? null,
          description: customer.description ?? '',
          internal_notes: customer.internalNotes ?? '',
          special_requirements: customer.specialRequirements ?? '',
          customer_source: customer.customerSource ?? booking.customerSource ?? null,
          payment_qr_shared: customer.paymentQrShared ?? booking.paymentQrShared ?? null,
          created_by: req.authUser!.id,
          updated_by: req.authUser!.id,
        })
        .select('id, customer_code')
        .single();
      if (custErr || !newCust) throw custErr ?? new AppError(500, 'CUSTOMER_CREATE_FAILED', 'Unable to save customer.');
      customerId = newCust.id as string;
      customerCode = newCust.customer_code as string;
    }

    // 4. Authoritative amount calculation in integer paise
    const paxCount = Math.max(1, Number(booking.numberOfPersons ?? 1));
    const expectedPkgAmount =
      multiCategoryTotalPaise !== null
        ? fromPaise(multiCategoryTotalPaise)
        : listPrice !== null
          ? pricingUnit === 'per_person'
            ? fromPaise(toPaise(listPrice) * paxCount)
            : listPrice
          : null;

    const pkgAmount =
      multiCategoryTotalPaise !== null
        ? fromPaise(multiCategoryTotalPaise)
        : booking.packageAmount !== undefined
          ? fromPaise(toPaise(booking.packageAmount))
          : expectedPkgAmount !== null
            ? expectedPkgAmount
            : 0;
    const discountAmount = fromPaise(toPaise(booking.discountAmount ?? 0));
    const computedNet = fromPaise(Math.max(0, toPaise(pkgAmount) - toPaise(discountAmount)));
    const finalAgreedAmount =
      booking.finalAgreedAmount !== undefined
        ? fromPaise(toPaise(booking.finalAgreedAmount))
        : computedNet;

    const priceOverridden =
      (expectedPkgAmount !== null && toPaise(pkgAmount) !== toPaise(expectedPkgAmount)) ||
      (booking.finalAgreedAmount !== undefined && toPaise(finalAgreedAmount) !== toPaise(computedNet));

    // Validate initial advance does not exceed agreed amount if agreed amount > 0
    if (
      initialPayment &&
      finalAgreedAmount > 0 &&
      toPaise(initialPayment.amount) > toPaise(finalAgreedAmount)
    ) {
      throw new AppError(
        400,
        'ADVANCE_EXCEEDS_TOTAL',
        'Initial advance amount cannot exceed the final agreed package amount.'
      );
    }

    // 5. Save booking with daily DDMMYYYY### booking ID (retry once on collision)
    let createdBooking: { id: string; booking_code: string; final_agreed_amount: number } | null = null;
    let bookErr: { code?: string; message?: string } | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const bookingCode = await generateNextDailyBookingCode(supabase);
      const { data, error } = await supabase
        .from('bookings')
        .insert({
          booking_code: bookingCode,
          customer_id: customerId,
          package_id: booking.packageId ?? null,
          category_id: primaryCategoryId,
          departure_id: booking.departureId ?? null,
          ...pkgSnap,
          customer_type: booking.customerType ?? (customer.customerType as string | null) ?? null,
          number_of_persons: booking.numberOfPersons ?? null,
          package_amount: pkgAmount,
          discount_amount: discountAmount,
          final_agreed_amount: finalAgreedAmount,
          price_overridden: priceOverridden,
          price_override_reason: priceOverridden ? booking.priceOverrideReason ?? 'Manual price override at registration' : null,
          booking_status: booking.bookingStatus,
          program_status: booking.programStatus,
          assigned_employee_id: booking.assignedEmployeeId ?? req.authUser!.id,
          booking_notes: booking.bookingNotes ?? '',
          internal_notes: booking.internalNotes ?? (customer.internalNotes as string) ?? '',
          special_requirements: booking.specialRequirements ?? (customer.specialRequirements as string) ?? '',
          customer_source: booking.customerSource ?? (customer.customerSource as string | null) ?? null,
          payment_qr_shared: booking.paymentQrShared ?? (customer.paymentQrShared as boolean | null) ?? null,
          created_by: req.authUser!.id,
          updated_by: req.authUser!.id,
        })
        .select('id, booking_code, final_agreed_amount')
        .single();

      if (!error && data) {
        createdBooking = data as { id: string; booking_code: string; final_agreed_amount: number };
        bookErr = null;
        break;
      }
      bookErr = error;
      if (error?.code !== '23505') break;
    }

    if (bookErr || !createdBooking) {
      throw bookErr ?? new AppError(500, 'BOOKING_CREATE_FAILED', 'Unable to save booking.');
    }

    // 6. Save initial payment as a separate transaction row if provided
    let paymentRow = null;
    if (initialPayment && initialPayment.amount > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const { data: p, error: payErr } = await supabase
        .from('payments')
        .insert({
          booking_id: createdBooking.id,
          payment_type: 'advance',
          amount: fromPaise(toPaise(initialPayment.amount)),
          payment_date: initialPayment.paymentDate ?? today,
          payment_method: initialPayment.paymentMethod ?? 'upi',
          transaction_reference: initialPayment.transactionReference ?? '',
          notes: initialPayment.notes ?? '',
          recorded_by: req.authUser!.id,
        })
        .select('id, amount, payment_date, payment_method, transaction_reference')
        .single();
      if (payErr) throw payErr;
      paymentRow = p;
    }

    const paymentSummary = computePaymentSummary(
      finalAgreedAmount,
      paymentRow ? [{ amount: Number(paymentRow.amount), payment_type: 'advance' }] : []
    );

    // 7. If converting an enquiry, link booking/customer and mark Converted (stop follow-ups)
    let convertedEnquiryId: string | null = null;
    if (enquiryRecord) {
      const { data: convUpdated, error: convErr } = await supabase
        .from('enquiries')
        .update({
          status: 'converted',
          converted_customer_id: customerId,
          converted_booking_id: createdBooking.id,
          converted_at: new Date().toISOString(),
          next_follow_up_date: null,
          updated_by: req.authUser!.id,
        })
        .eq('id', enquiryRecord.id)
        .neq('status', 'converted')
        .select('id')
        .maybeSingle();

      if (convErr) {
        throw convErr;
      }
      if (convUpdated) {
        convertedEnquiryId = enquiryRecord.id;
        await Promise.all([
          supabase.from('enquiry_activities').insert({
            enquiry_id: enquiryRecord.id,
            actor_id: req.authUser!.id,
            activity_type: 'converted',
            summary: `Converted to booking ${createdBooking.booking_code} (customer ${customerCode}). Follow-up reminders stopped.`,
            metadata: {
              bookingId: createdBooking.id,
              bookingCode: createdBooking.booking_code,
              customerId,
              customerCode,
            },
          }),
          writeAuditLog({
            actor: req.authUser!,
            action: 'ENQUIRY_CONVERTED',
            entityType: 'enquiry',
            entityId: enquiryRecord.id,
            oldValues: { status: enquiryRecord.status },
            newValues: {
              status: 'converted',
              convertedBookingId: createdBooking.id,
              convertedCustomerId: customerId,
            },
          }),
        ]);
      } else {
        warnings.push('Enquiry was already converted concurrently by another request.');
      }
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: priceOverridden ? 'BOOKING_CREATED_PRICE_OVERRIDDEN' : 'BOOKING_CREATED',
      entityType: 'booking',
      entityId: createdBooking.id as string,
      newValues: {
        customerId,
        customerCode,
        bookingCode: createdBooking.booking_code,
        enquiryId: convertedEnquiryId,
        listPrice,
        packageAmount: pkgAmount,
        discountAmount,
        finalAgreedAmount,
        priceOverridden,
        priceOverrideReason: booking.priceOverrideReason ?? null,
        initialAdvance: paymentRow ? Number(paymentRow.amount) : 0,
      },
    });

    await invalidateDashboardCache();

    res.status(201).json({
      customer: { id: customerId, customerCode },
      booking: {
        id: createdBooking.id,
        bookingCode: createdBooking.booking_code,
        finalAgreedAmount,
        priceOverridden,
      },
      convertedEnquiryId,
      initialPayment: paymentRow,
      paymentSummary,
      warnings,
    });
  })
);

customersRouter.patch(
  '/:id',
  validateBody(updateCustomerSchema),
  asyncHandler(async (req, res) => {
    const customerId = parseUuidParam(req.params.id, 'customer ID');
    const body = req.body as Record<string, unknown>;
    const supabase = getSupabaseAdmin();

    const { data: existing } = await supabase
      .from('customers')
      .select('id, full_name, primary_mobile')
      .eq('id', customerId)
      .single();
    if (!existing) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    }

    const map: Record<string, string> = {
      fullName: 'full_name',
      primaryMobile: 'primary_mobile',
      whatsappNumber: 'whatsapp_number',
      email: 'email',
      alternateMobile: 'alternate_mobile',
      customerType: 'customer_type',
      description: 'description',
      internalNotes: 'internal_notes',
      specialRequirements: 'special_requirements',
      customerSource: 'customer_source',
      paymentQrShared: 'payment_qr_shared',
    };

    const updates: Record<string, unknown> = { updated_by: req.authUser!.id };
    for (const [k, col] of Object.entries(map)) {
      if (body[k] !== undefined) updates[col] = body[k];
    }

    const { data: updated, error } = await supabase
      .from('customers')
      .update(updates)
      .eq('id', customerId)
      .select('id, customer_code, full_name, primary_mobile, whatsapp_number, email, updated_at')
      .single();

    if (error || !updated) throw error ?? new AppError(500, 'UPDATE_FAILED', 'Unable to update customer.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'CUSTOMER_UPDATED',
      entityType: 'customer',
      entityId: customerId,
      oldValues: existing,
      newValues: updates,
    });

    await invalidateDashboardCache();

    res.json({ customer: updated });
  })
);

customersRouter.delete(
  '/:id',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const customerId = parseUuidParam(req.params.id, 'customerId');
    const supabase = getSupabaseAdmin();

    const { data: existing, error: fetchErr } = await supabase
      .from('customers')
      .select('id, customer_code, full_name, primary_mobile')
      .eq('id', customerId)
      .single();

    if (fetchErr || !existing) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    }

    const { data: customerBookings, error: bookingsFetchErr } = await supabase
      .from('bookings')
      .select('id')
      .eq('customer_id', customerId);

    if (bookingsFetchErr) throw bookingsFetchErr;

    const bookingIds = (customerBookings ?? []).map((b: { id: string }) => b.id);

    if (bookingIds.length > 0) {
      const childTables = [
        'receipts',
        'communication_logs',
        'gst_transactions',
        'gst_records',
        'payments',
      ] as const;

      for (const table of childTables) {
        const { error: childErr } = await supabase
          .from(table)
          .delete()
          .in('booking_id', bookingIds);
        if (childErr) throw childErr;
      }

      const { error: bookingsDelErr } = await supabase
        .from('bookings')
        .delete()
        .eq('customer_id', customerId);
      if (bookingsDelErr) throw bookingsDelErr;
    }

    const { error: customerDelErr } = await supabase
      .from('customers')
      .delete()
      .eq('id', customerId);

    if (customerDelErr) throw customerDelErr;

    await writeAuditLog({
      actor: req.authUser!,
      action: 'CUSTOMER_DELETED',
      entityType: 'customer',
      entityId: customerId,
      oldValues: existing,
    });

    await invalidateDashboardCache();

    res.json({ message: 'Customer deleted permanently.' });
  })
);
