import { getSupabaseAdmin } from '../lib/supabase';
import { escapePostgrestSearch, fromPaise, toPaise } from '../lib/sanitize';
import { computePaymentSummary } from './paymentService';
import type { DerivedPaymentStatus, GstStatus } from '../types/domain';

export interface AnalyticsFilters {
  search?: string;
  packageId?: string;
  categoryId?: string;
  departureId?: string;
  destination?: string;
  travelFrom?: string;
  travelTo?: string;
  createdFrom?: string;
  createdTo?: string;
  month?: number;
  year?: number;
  bookingStatus?: string;
  programStatus?: string;
  customerType?: string;
  customerSource?: string;
  assignedEmployeeId?: string;
  paymentStatus?: DerivedPaymentStatus;
  paymentMethod?: string;
  gstStatus?: GstStatus;
  hasOutstanding?: 'true' | 'false';
  minPax?: number;
  maxPax?: number;
  bookingCode?: string;
  customerName?: string;
  mobile?: string;
  categoryName?: string;
  sortBy?: 'created_at' | 'booking_date' | 'travel_start_snapshot' | 'final_agreed_amount' | 'booking_code' | 'number_of_persons';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

const ALLOWED_SORT_COLUMNS = new Set([
  'created_at',
  'booking_date',
  'travel_start_snapshot',
  'final_agreed_amount',
  'booking_code',
  'number_of_persons',
]);

export interface EnrichedBookingRow {
  id: string;
  bookingCode: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  primaryMobile: string;
  whatsappNumber: string;
  email: string;
  destination: string;
  packageId: string | null;
  packageName: string;
  categoryId: string | null;
  categoryName: string;
  pricingUnit: string | null;
  departureId: string | null;
  travelStart: string | null;
  travelEnd: string | null;
  durationDays: number | null;
  durationNights: number | null;
  customerType: string | null;
  numberOfPersons: number;
  packageAmount: number;
  discountAmount: number;
  finalAgreedAmount: number;
  totalReceived: number;
  totalRefunded: number;
  netReceived: number;
  outstandingBalance: number;
  paymentCount: number;
  paymentStatus: DerivedPaymentStatus;
  paymentMethods: string[];
  latestPaymentDate: string | null;
  gstApplicable: boolean;
  gstPercentage: number;
  gstAmount: number;
  gstPaidAmount: number;
  gstOutstanding: number;
  gstStatus: GstStatus;
  gstin: string;
  gstInvoiceRef: string;
  bookingStatus: string;
  programStatus: string;
  customerSource: string | null;
  paymentQrShared: boolean | null;
  assignedEmployeeId: string | null;
  assignedEmployeeName: string;
  priceOverridden: boolean;
  bookingDate: string;
  createdAt: string;
}

export interface AnalyticsSummary {
  totalPackages: number;
  activePackages: number;
  totalCustomers: number;
  totalBookings: number;
  totalPassengers: number;
  totalPackageValue: number;
  totalAdvanceReceived: number;
  totalRefunds: number;
  outstandingBalance: number;
  upcomingPrograms: number;
  inProgressPrograms: number;
  completedPrograms: number;
  totalPaymentTransactions: number;
  gstApplicableCount: number;
  gstPaidCount: number;
  gstPartiallyPaidCount: number;
  gstPendingCount: number;
  totalGstCollected: number;
  totalGstPending: number;
}

/**
 * Checks whether a booking's travel date range overlaps [from, to].
 */
function overlapsDateRange(
  start: string | null,
  end: string | null,
  from?: string,
  to?: string
): boolean {
  if (!from && !to) return true;
  if (!start && !end) return false;
  const s = start ?? end!;
  const e = end ?? start!;
  if (from && e < from) return false;
  if (to && s > to) return false;
  return true;
}

/**
 * Queries bookings with joined customer, employee, payment ledger, and GST record,
 * applies all simultaneous filters (including date overlap and derived payment/GST status),
 * and computes exact summary cards on integer-paise arithmetic.
 */
export async function queryFilteredAnalytics(
  filters: AnalyticsFilters,
  options?: { paginate?: boolean }
): Promise<{
  items: EnrichedBookingRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: AnalyticsSummary;
}> {
  const startMs = Date.now();
  const supabase = getSupabaseAdmin();

  const sortBy = filters.sortBy && ALLOWED_SORT_COLUMNS.has(filters.sortBy) ? filters.sortBy : 'created_at';
  const ascending = filters.sortDir === 'asc';

  let query = supabase
    .from('bookings')
    .select(
      `
      id,
      booking_code,
      customer_id,
      package_id,
      category_id,
      departure_id,
      package_name_snapshot,
      destination_snapshot,
      category_name_snapshot,
      pricing_unit_snapshot,
      travel_start_snapshot,
      travel_end_snapshot,
      duration_days_snapshot,
      duration_nights_snapshot,
      customer_type,
      number_of_persons,
      package_amount,
      discount_amount,
      final_agreed_amount,
      price_overridden,
      booking_date,
      booking_status,
      program_status,
      customer_source,
      payment_qr_shared,
      assigned_employee_id,
      created_at,
      customers:customer_id (
        id,
        customer_code,
        full_name,
        primary_mobile,
        whatsapp_number,
        email,
        customer_source
      ),
      assignee:assigned_employee_id (
        id,
        full_name
      ),
      payments (
        id,
        amount,
        payment_type,
        payment_method,
        payment_date,
        is_voided
      ),
      gst_records (
        gst_applicable,
        gst_percentage,
        gst_amount,
        gst_paid_amount,
        gst_outstanding,
        gst_status,
        gstin,
        gst_invoice_ref
      )
      `
    )
    .order(sortBy, { ascending })
    .limit(5000);

  if (filters.packageId) query = query.eq('package_id', filters.packageId);
  if (filters.categoryId) query = query.eq('category_id', filters.categoryId);
  if (filters.departureId) query = query.eq('departure_id', filters.departureId);
  if (filters.destination) {
    const dest = escapePostgrestSearch(filters.destination);
    if (dest) query = query.ilike('destination_snapshot', `%${dest}%`);
  }
  if (filters.bookingStatus) query = query.eq('booking_status', filters.bookingStatus);
  if (filters.programStatus) query = query.eq('program_status', filters.programStatus);
  if (filters.customerType) query = query.eq('customer_type', filters.customerType);
  if (filters.customerSource) query = query.eq('customer_source', filters.customerSource);
  if (filters.assignedEmployeeId) query = query.eq('assigned_employee_id', filters.assignedEmployeeId);
  if (filters.createdFrom) query = query.gte('booking_date', `${filters.createdFrom}T00:00:00.000Z`);
  if (filters.createdTo) query = query.lte('booking_date', `${filters.createdTo}T23:59:59.999Z`);
  if (filters.minPax !== undefined) query = query.gte('number_of_persons', filters.minPax);
  if (filters.maxPax !== undefined) query = query.lte('number_of_persons', filters.maxPax);
  if (filters.bookingCode) {
    const code = escapePostgrestSearch(filters.bookingCode);
    if (code) query = query.ilike('booking_code', `%${code}%`);
  }
  if (filters.categoryName) {
    const cat = escapePostgrestSearch(filters.categoryName);
    if (cat) query = query.ilike('category_name_snapshot', `%${cat}%`);
  }

  const [{ data: rows, error }, { data: pkgStats }] = await Promise.all([
    query,
    supabase.from('packages').select('id, status'),
  ]);

  if (error) {
    throw error;
  }

  // Build month/year overlap bounds if provided
  let monthFrom: string | undefined;
  let monthTo: string | undefined;
  if (filters.month && filters.year) {
    const mm = String(filters.month).padStart(2, '0');
    const lastDay = new Date(filters.year, filters.month, 0).getDate();
    monthFrom = `${filters.year}-${mm}-01`;
    monthTo = `${filters.year}-${mm}-${String(lastDay).padStart(2, '0')}`;
  } else if (filters.year) {
    monthFrom = `${filters.year}-01-01`;
    monthTo = `${filters.year}-12-31`;
  }

  const searchLower = filters.search?.trim().toLowerCase() ?? '';
  const nameLower = filters.customerName?.trim().toLowerCase() ?? '';
  const mobileLower = filters.mobile?.replace(/\s+/g, '').toLowerCase() ?? '';

  const filtered: EnrichedBookingRow[] = [];

  for (const raw of rows ?? []) {
    const cust = Array.isArray(raw.customers) ? raw.customers[0] : raw.customers;
    const assignee = Array.isArray(raw.assignee) ? raw.assignee[0] : raw.assignee;
    const payRows = Array.isArray(raw.payments) ? raw.payments : [];
    const gstRaw = Array.isArray(raw.gst_records) ? raw.gst_records[0] : raw.gst_records;

    const travelStart = (raw.travel_start_snapshot as string | null) ?? null;
    const travelEnd = (raw.travel_end_snapshot as string | null) ?? null;

    // Overlap check for travel date filter
    if (!overlapsDateRange(travelStart, travelEnd, filters.travelFrom, filters.travelTo)) {
      continue;
    }

    // Overlap check for month/year filter
    if (monthFrom && monthTo) {
      if (!overlapsDateRange(travelStart, travelEnd, monthFrom, monthTo)) continue;
    } else if (filters.month && !filters.year) {
      if (!travelStart && !travelEnd) continue;
      const startM = travelStart ? Number(travelStart.slice(5, 7)) : null;
      const endM = travelEnd ? Number(travelEnd.slice(5, 7)) : null;
      if (startM !== filters.month && endM !== filters.month) continue;
    }

    const paySummary = computePaymentSummary(Number(raw.final_agreed_amount ?? 0), payRows);
    const validPayments = payRows.filter((p) => !p.is_voided);
    const methods = Array.from(new Set(validPayments.map((p) => String(p.payment_method))));
    const latestPaymentDate =
      validPayments
        .map((p) => String(p.payment_date ?? ''))
        .filter(Boolean)
        .sort()
        .at(-1) ?? null;

    const gstApplicable = Boolean(gstRaw?.gst_applicable);
    const gstStatus: GstStatus = (gstRaw?.gst_status as GstStatus | undefined) ?? 'not_applicable';

    const row: EnrichedBookingRow = {
      id: raw.id as string,
      bookingCode: raw.booking_code as string,
      customerId: raw.customer_id as string,
      customerCode: (cust?.customer_code as string | undefined) ?? '',
      customerName: (cust?.full_name as string | null) ?? '',
      primaryMobile: (cust?.primary_mobile as string | null) ?? '',
      whatsappNumber: (cust?.whatsapp_number as string | null) ?? '',
      email: (cust?.email as string | null) ?? '',
      destination: (raw.destination_snapshot as string | null) ?? '',
      packageId: (raw.package_id as string | null) ?? null,
      packageName: (raw.package_name_snapshot as string | null) ?? '',
      categoryId: (raw.category_id as string | null) ?? null,
      categoryName: (raw.category_name_snapshot as string | null) ?? '',
      pricingUnit: (raw.pricing_unit_snapshot as string | null) ?? null,
      departureId: (raw.departure_id as string | null) ?? null,
      travelStart,
      travelEnd,
      durationDays: (raw.duration_days_snapshot as number | null) ?? null,
      durationNights: (raw.duration_nights_snapshot as number | null) ?? null,
      customerType: (raw.customer_type as string | null) ?? null,
      numberOfPersons: Number(raw.number_of_persons ?? 0),
      packageAmount: Number(raw.package_amount ?? 0),
      discountAmount: Number(raw.discount_amount ?? 0),
      finalAgreedAmount: Number(raw.final_agreed_amount ?? 0),
      totalReceived: paySummary.totalReceived,
      totalRefunded: paySummary.totalRefunded,
      netReceived: paySummary.netReceived,
      outstandingBalance: paySummary.outstandingBalance,
      paymentCount: paySummary.paymentCount,
      paymentStatus: paySummary.paymentStatus,
      paymentMethods: methods,
      latestPaymentDate,
      gstApplicable,
      gstPercentage: Number(gstRaw?.gst_percentage ?? 0),
      gstAmount: Number(gstRaw?.gst_amount ?? 0),
      gstPaidAmount: Number(gstRaw?.gst_paid_amount ?? 0),
      gstOutstanding: Number(gstRaw?.gst_outstanding ?? 0),
      gstStatus,
      gstin: (gstRaw?.gstin as string | undefined) ?? '',
      gstInvoiceRef: (gstRaw?.gst_invoice_ref as string | undefined) ?? '',
      bookingStatus: raw.booking_status as string,
      programStatus: raw.program_status as string,
      customerSource: ((raw.customer_source ?? cust?.customer_source) as string | null) ?? null,
      paymentQrShared: (raw.payment_qr_shared as boolean | null) ?? null,
      assignedEmployeeId: (raw.assigned_employee_id as string | null) ?? null,
      assignedEmployeeName: (assignee?.full_name as string | undefined) ?? '',
      priceOverridden: Boolean(raw.price_overridden),
      bookingDate: raw.booking_date as string,
      createdAt: raw.created_at as string,
    };

    if (filters.paymentStatus && row.paymentStatus !== filters.paymentStatus) continue;
    if (filters.paymentMethod && !row.paymentMethods.includes(filters.paymentMethod)) continue;
    if (filters.gstStatus && row.gstStatus !== filters.gstStatus) continue;
    if (filters.hasOutstanding === 'true' && row.outstandingBalance <= 0) continue;
    if (filters.hasOutstanding === 'false' && row.outstandingBalance > 0) continue;

    if (nameLower && !row.customerName.toLowerCase().includes(nameLower)) continue;
    if (mobileLower) {
      const m1 = row.primaryMobile.replace(/\s+/g, '').toLowerCase();
      const m2 = row.whatsappNumber.replace(/\s+/g, '').toLowerCase();
      if (!m1.includes(mobileLower) && !m2.includes(mobileLower)) continue;
    }

    if (searchLower) {
      const haystack = [
        row.bookingCode,
        row.customerCode,
        row.customerName,
        row.primaryMobile,
        row.whatsappNumber,
        row.email,
        row.destination,
        row.packageName,
        row.categoryName,
        row.assignedEmployeeName,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchLower)) continue;
    }

    filtered.push(row);
  }

  // Compute summary metrics across ALL matching filtered records
  const uniqueCustomerIds = new Set<string>();
  let totalPassengers = 0;
  let valuePaise = 0;
  let receivedPaise = 0;
  let refundPaise = 0;
  let outstandingPaise = 0;
  let upcomingPrograms = 0;
  let inProgressPrograms = 0;
  let completedPrograms = 0;
  let totalPaymentTransactions = 0;
  let gstApplicableCount = 0;
  let gstPaidCount = 0;
  let gstPartiallyPaidCount = 0;
  let gstPendingCount = 0;
  let gstCollectedPaise = 0;
  let gstPendingPaise = 0;

  for (const r of filtered) {
    uniqueCustomerIds.add(r.customerId);
    if (r.bookingStatus !== 'cancelled') {
      totalPassengers += r.numberOfPersons;
      valuePaise += toPaise(r.finalAgreedAmount);
      outstandingPaise += toPaise(r.outstandingBalance);
    }
    receivedPaise += toPaise(r.netReceived);
    refundPaise += toPaise(r.totalRefunded);
    totalPaymentTransactions += r.paymentCount;

    if (r.programStatus === 'upcoming') upcomingPrograms += 1;
    else if (r.programStatus === 'in_progress') inProgressPrograms += 1;
    else if (r.programStatus === 'completed') completedPrograms += 1;

    if (r.gstApplicable) {
      gstApplicableCount += 1;
      gstCollectedPaise += toPaise(r.gstPaidAmount);
      gstPendingPaise += toPaise(r.gstOutstanding);
      if (r.gstStatus === 'paid') gstPaidCount += 1;
      else if (r.gstStatus === 'partially_paid') gstPartiallyPaidCount += 1;
      else if (r.gstStatus === 'pending') gstPendingCount += 1;
    }
  }

  const totalPackages = (pkgStats ?? []).length;
  const activePackages = (pkgStats ?? []).filter((p) => p.status === 'active').length;

  const summary: AnalyticsSummary = {
    totalPackages,
    activePackages,
    totalCustomers: uniqueCustomerIds.size,
    totalBookings: filtered.length,
    totalPassengers,
    totalPackageValue: fromPaise(valuePaise),
    totalAdvanceReceived: fromPaise(receivedPaise),
    totalRefunds: fromPaise(refundPaise),
    outstandingBalance: fromPaise(outstandingPaise),
    upcomingPrograms,
    inProgressPrograms,
    completedPrograms,
    totalPaymentTransactions,
    gstApplicableCount,
    gstPaidCount,
    gstPartiallyPaidCount,
    gstPendingCount,
    totalGstCollected: fromPaise(gstCollectedPaise),
    totalGstPending: fromPaise(gstPendingPaise),
  };

  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 25;
  const paginate = options?.paginate ?? true;

  const items = paginate
    ? filtered.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize)
    : filtered;

  console.info(
    JSON.stringify({
      level: 'info',
      event: 'analytics_query',
      durationMs: Date.now() - startMs,
      matchedCount: filtered.length,
      page,
      pageSize,
    })
  );

  return {
    items,
    total: filtered.length,
    page,
    pageSize,
    summary,
  };
}

/**
 * Pure non-PII aggregate summary counts for the dashboard KPI strip.
 * Safe to cache in Redis/Valkey.
 */
export async function getDashboardSummaryStats(): Promise<AnalyticsSummary> {
  const startMs = Date.now();
  const supabase = getSupabaseAdmin();

  const [
    { data: pkgStats, error: pkgErr },
    { count: totalCustomersCount, error: custErr },
    { data: bookingStats, error: bookErr },
    { data: validPayments, error: payErr },
  ] = await Promise.all([
    supabase.from('packages').select('status'),
    supabase.from('customers').select('id', { count: 'exact', head: true }),
    supabase
      .from('bookings')
      .select('booking_status, program_status, number_of_persons, final_agreed_amount'),
    supabase.from('payments').select('amount, payment_type').eq('is_voided', false),
  ]);

  if (pkgErr) throw pkgErr;
  if (custErr) throw custErr;
  if (bookErr) throw bookErr;
  if (payErr) throw payErr;

  let totalPassengers = 0;
  let valuePaise = 0;
  let upcomingPrograms = 0;
  let inProgressPrograms = 0;
  let completedPrograms = 0;

  for (const b of bookingStats ?? []) {
    if (b.booking_status !== 'cancelled') {
      totalPassengers += Number(b.number_of_persons ?? 0);
      valuePaise += toPaise(Number(b.final_agreed_amount ?? 0));
    }
    if (b.program_status === 'upcoming') upcomingPrograms += 1;
    else if (b.program_status === 'in_progress') inProgressPrograms += 1;
    else if (b.program_status === 'completed') completedPrograms += 1;
  }

  let receivedPaise = 0;
  let refundPaise = 0;
  for (const p of validPayments ?? []) {
    const pPaise = toPaise(Number(p.amount ?? 0));
    if (p.payment_type === 'refund') {
      refundPaise += pPaise;
      receivedPaise -= pPaise;
    } else {
      receivedPaise += pPaise;
    }
  }

  const outstandingPaise = Math.max(0, valuePaise - receivedPaise);
  const totalPackages = (pkgStats ?? []).length;
  const activePackages = (pkgStats ?? []).filter((p) => p.status === 'active').length;

  console.info(
    JSON.stringify({
      level: 'info',
      event: 'dashboard_summary_stats_query',
      durationMs: Date.now() - startMs,
      bookingCount: (bookingStats ?? []).length,
    })
  );

  return {
    totalPackages,
    activePackages,
    totalCustomers: totalCustomersCount ?? 0,
    totalBookings: (bookingStats ?? []).length,
    totalPassengers,
    totalPackageValue: fromPaise(valuePaise),
    totalAdvanceReceived: fromPaise(receivedPaise),
    totalRefunds: fromPaise(refundPaise),
    outstandingBalance: fromPaise(outstandingPaise),
    upcomingPrograms,
    inProgressPrograms,
    completedPrograms,
    totalPaymentTransactions: (validPayments ?? []).length,
    gstApplicableCount: 0,
    gstPaidCount: 0,
    gstPartiallyPaidCount: 0,
    gstPendingCount: 0,
    totalGstCollected: 0,
    totalGstPending: 0,
  };
}

/**
 * Fetches the latest booking rows with customer details directly from PostgreSQL.
 * Never cached in Redis because it contains customer PII.
 */
export async function getRecentBookings(limit = 8): Promise<EnrichedBookingRow[]> {
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit)));
  const supabase = getSupabaseAdmin();

  const { data: recentRaw, error: recErr } = await supabase
    .from('bookings')
    .select(
      `
      id,
      booking_code,
      customer_id,
      package_id,
      category_id,
      departure_id,
      package_name_snapshot,
      destination_snapshot,
      category_name_snapshot,
      pricing_unit_snapshot,
      travel_start_snapshot,
      travel_end_snapshot,
      duration_days_snapshot,
      duration_nights_snapshot,
      customer_type,
      number_of_persons,
      package_amount,
      discount_amount,
      final_agreed_amount,
      price_overridden,
      booking_date,
      booking_status,
      program_status,
      customer_source,
      payment_qr_shared,
      assigned_employee_id,
      created_at,
      customers:customer_id (
        id,
        customer_code,
        full_name,
        primary_mobile,
        whatsapp_number,
        email,
        customer_source
      ),
      assignee:assigned_employee_id (
        id,
        full_name
      ),
      payments (
        id,
        amount,
        payment_type,
        payment_method,
        payment_date,
        is_voided
      )
      `
    )
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (recErr) throw recErr;

  return (recentRaw ?? []).map((raw) => {
    const cust = Array.isArray(raw.customers) ? raw.customers[0] : raw.customers;
    const assignee = Array.isArray(raw.assignee) ? raw.assignee[0] : raw.assignee;
    const payRows = Array.isArray(raw.payments) ? raw.payments : [];
    const paySummary = computePaymentSummary(Number(raw.final_agreed_amount ?? 0), payRows);
    const nonVoided = payRows.filter((p) => !p.is_voided);

    return {
      id: raw.id as string,
      bookingCode: raw.booking_code as string,
      customerId: raw.customer_id as string,
      customerCode: (cust?.customer_code as string | undefined) ?? '',
      customerName: (cust?.full_name as string | null) ?? '',
      primaryMobile: (cust?.primary_mobile as string | null) ?? '',
      whatsappNumber: (cust?.whatsapp_number as string | null) ?? '',
      email: (cust?.email as string | null) ?? '',
      destination: (raw.destination_snapshot as string | null) ?? '',
      packageId: (raw.package_id as string | null) ?? null,
      packageName: (raw.package_name_snapshot as string | null) ?? '',
      categoryId: (raw.category_id as string | null) ?? null,
      categoryName: (raw.category_name_snapshot as string | null) ?? '',
      pricingUnit: (raw.pricing_unit_snapshot as string | null) ?? null,
      departureId: (raw.departure_id as string | null) ?? null,
      travelStart: (raw.travel_start_snapshot as string | null) ?? null,
      travelEnd: (raw.travel_end_snapshot as string | null) ?? null,
      durationDays: (raw.duration_days_snapshot as number | null) ?? null,
      durationNights: (raw.duration_nights_snapshot as number | null) ?? null,
      customerType: (raw.customer_type as string | null) ?? null,
      numberOfPersons: Number(raw.number_of_persons ?? 0),
      packageAmount: Number(raw.package_amount ?? 0),
      discountAmount: Number(raw.discount_amount ?? 0),
      finalAgreedAmount: Number(raw.final_agreed_amount ?? 0),
      totalReceived: paySummary.totalReceived,
      totalRefunded: paySummary.totalRefunded,
      netReceived: paySummary.netReceived,
      outstandingBalance: paySummary.outstandingBalance,
      paymentCount: paySummary.paymentCount,
      paymentStatus: paySummary.paymentStatus,
      paymentMethods: Array.from(new Set(nonVoided.map((p) => String(p.payment_method)))),
      latestPaymentDate: null,
      gstApplicable: false,
      gstPercentage: 0,
      gstAmount: 0,
      gstPaidAmount: 0,
      gstOutstanding: 0,
      gstStatus: 'not_applicable',
      gstin: '',
      gstInvoiceRef: '',
      bookingStatus: raw.booking_status as string,
      programStatus: raw.program_status as string,
      customerSource: ((raw.customer_source ?? cust?.customer_source) as string | null) ?? null,
      paymentQrShared: (raw.payment_qr_shared as boolean | null) ?? null,
      assignedEmployeeId: (raw.assigned_employee_id as string | null) ?? null,
      assignedEmployeeName: (assignee?.full_name as string | undefined) ?? '',
      priceOverridden: Boolean(raw.price_overridden),
      bookingDate: raw.booking_date as string,
      createdAt: raw.created_at as string,
    };
  });
}

export async function getDashboardOverview(): Promise<{
  summary: AnalyticsSummary;
  recentBookings: EnrichedBookingRow[];
}> {
  const [summary, recentBookings] = await Promise.all([
    getDashboardSummaryStats(),
    getRecentBookings(8),
  ]);
  return { summary, recentBookings };
}
