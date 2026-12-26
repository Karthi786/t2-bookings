import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { escapePostgrestSearch } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import {
  ENQUIRY_STATUS_LABELS,
  canAccessEnquiry,
  canReassignEnquiry,
  classifyFollowUp,
  isTerminalEnquiryStatus,
  normalizeMobileForMatch,
  summarizeEnquiryFollowUps,
  summarizeEnquiryStatuses,
  type EnquiryStatus,
} from '../lib/enquiryHelpers';
import { requireAuth, requireRole } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import {
  createEnquirySchema,
  enquiryNoteSchema,
  enquiryQuerySchema,
  updateEnquirySchema,
} from '../validators/schemas';

export const enquiriesRouter = Router();

enquiriesRouter.use(requireAuth);

interface EnquiryRow {
  id: string;
  enquiry_code: string;
  full_name: string | null;
  mobile_number: string | null;
  mobile_digits: string | null;
  interested_destination: string | null;
  interested_package_id: string | null;
  interested_package_name_snapshot: string | null;
  interested_departure_id: string | null;
  number_of_persons: number | null;
  expected_travel_date: string | null;
  expected_travel_end_date: string | null;
  enquiry_source: string | null;
  notes: string;
  status: EnquiryStatus;
  next_follow_up_date: string | null;
  assigned_employee_id: string;
  converted_customer_id: string | null;
  converted_booking_id: string | null;
  converted_at: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

const ALLOWED_SORT_COLUMNS: Record<string, string> = {
  created_at: 'created_at',
  next_follow_up_date: 'next_follow_up_date',
  expected_travel_date: 'expected_travel_date',
  enquiry_code: 'enquiry_code',
};

function mapEnquiryDto(
  row: EnquiryRow,
  employeeMap: Map<string, { fullName: string; role: string }>,
  now: Date = new Date()
) {
  const emp = employeeMap.get(row.assigned_employee_id);
  const followUpBucket = classifyFollowUp(row.status, row.next_follow_up_date, now);
  return {
    id: row.id,
    enquiryCode: row.enquiry_code,
    fullName: row.full_name ?? '',
    mobileNumber: row.mobile_number ?? '',
    interestedDestination: row.interested_destination ?? '',
    interestedPackageId: row.interested_package_id,
    interestedPackageName: row.interested_package_name_snapshot ?? '',
    interestedDepartureId: row.interested_departure_id ?? null,
    numberOfPersons: row.number_of_persons,
    expectedTravelDate: row.expected_travel_date,
    expectedTravelEndDate: row.expected_travel_end_date ?? null,
    enquirySource: row.enquiry_source,
    notes: row.notes ?? '',
    status: row.status,
    nextFollowUpDate: row.next_follow_up_date,
    followUpBucket,
    assignedEmployeeId: row.assigned_employee_id,
    assignedEmployeeName: emp?.fullName ?? 'Unassigned',
    convertedCustomerId: row.converted_customer_id,
    convertedBookingId: row.converted_booking_id,
    convertedAt: row.converted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadEmployeeMap(ids: string[]): Promise<Map<string, { fullName: string; role: string }>> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  const map = new Map<string, { fullName: string; role: string }>();
  if (uniqueIds.length === 0) return map;

  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from('profiles')
    .select('id, full_name, role')
    .in('id', uniqueIds);

  for (const p of data ?? []) {
    map.set(String(p.id), {
      fullName: String(p.full_name ?? 'Employee'),
      role: String(p.role ?? 'team'),
    });
  }
  return map;
}

async function findDuplicatesByMobile(
  mobileRaw: string | null | undefined,
  actor: NonNullable<Express.Request['authUser']>,
  excludeEnquiryId?: string
) {
  const matchDigits = normalizeMobileForMatch(mobileRaw);
  if (!matchDigits) {
    return { enquiries: [], customers: [] };
  }

  const supabase = getSupabaseAdmin();
  const escaped = escapePostgrestSearch(matchDigits);
  if (!escaped) {
    return { enquiries: [], customers: [] };
  }

  // Query matching enquiries by normalized digits suffix
  let enqQuery = supabase
    .from('enquiries')
    .select('id, enquiry_code, full_name, mobile_number, status, assigned_employee_id, created_at')
    .ilike('mobile_digits', `%${escaped}`)
    .order('created_at', { ascending: false })
    .limit(10);

  if (excludeEnquiryId) {
    enqQuery = enqQuery.neq('id', excludeEnquiryId);
  }

  const [{ data: enqRows }, { data: custRows }] = await Promise.all([
    enqQuery,
    supabase
      .from('customers')
      .select('id, customer_code, full_name, primary_mobile, whatsapp_number')
      .or(`primary_mobile.ilike.%${escaped}%,whatsapp_number.ilike.%${escaped}%`)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  // Verify exact normalized trailing-digits match in JS so partial overlaps don't false-positive
  const matchedEnquiries = (enqRows ?? []).filter((e) => {
    const d = normalizeMobileForMatch(String(e.mobile_number ?? ''));
    return d === matchDigits;
  });

  const matchedCustomers = (custRows ?? []).filter((c) => {
    const p = normalizeMobileForMatch(String(c.primary_mobile ?? ''));
    const w = normalizeMobileForMatch(String(c.whatsapp_number ?? ''));
    return p === matchDigits || w === matchDigits;
  });

  const empMap = await loadEmployeeMap(
    matchedEnquiries.map((e) => String(e.assigned_employee_id ?? ''))
  );

  // Privacy: team members can open only their own duplicate enquiries (others show minimal status metadata)
  const safeEnquiries = matchedEnquiries.map((e) => {
    const canOpen = canAccessEnquiry(actor, {
      assigned_employee_id: e.assigned_employee_id as string | null,
    });
    const emp = empMap.get(String(e.assigned_employee_id ?? ''));
    return {
      id: canOpen ? e.id : null,
      enquiryCode: e.enquiry_code,
      fullName: canOpen ? (e.full_name ?? '') : 'Existing lead',
      status: e.status,
      assignedEmployeeName: emp?.fullName ?? 'Team Member',
      createdAt: e.created_at,
      canOpen,
    };
  });

  const safeCustomers = matchedCustomers.map((c) => ({
    id: c.id,
    customerCode: c.customer_code,
    fullName: c.full_name ?? '',
    primaryMobile: c.primary_mobile ?? '',
  }));

  return { enquiries: safeEnquiries, customers: safeCustomers };
}

/**
 * Lightweight duplicate detection endpoint for New Enquiry & Convert-to-Booking flows.
 */
enquiriesRouter.get(
  '/check-duplicate',
  asyncHandler(async (req, res) => {
    const mobile = typeof req.query.mobile === 'string' ? req.query.mobile.slice(0, 32) : '';
    const excludeIdRaw =
      typeof req.query.excludeId === 'string' && req.query.excludeId.trim()
        ? req.query.excludeId.trim()
        : undefined;
    const excludeId = excludeIdRaw ? parseUuidParam(excludeIdRaw, 'excludeId') : undefined;

    const duplicates = await findDuplicatesByMobile(mobile, req.authUser!, excludeId);
    res.json(duplicates);
  })
);

/**
 * Follow-up reminder summary for the signed-in employee (sidebar badge & reminder banner).
 * Owner/Manager see company-wide summary plus their own assigned count.
 */
enquiriesRouter.get(
  '/reminders/summary',
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    const isElevated = req.authUser!.role === 'owner' || req.authUser!.role === 'manager';

    let query = supabase
      .from('enquiries')
      .select('status, next_follow_up_date, assigned_employee_id')
      .not('status', 'in', '("converted","lost")');

    if (!isElevated) {
      query = query.eq('assigned_employee_id', req.authUser!.id);
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = (data ?? []) as Array<{
      status: string;
      next_follow_up_date: string | null;
      assigned_employee_id: string;
    }>;

    const myRows = rows.filter((r) => r.assigned_employee_id === req.authUser!.id);
    const overall = summarizeEnquiryFollowUps(rows);
    const mine = summarizeEnquiryFollowUps(myRows);

    res.json({
      overdue: overall.overdue,
      dueToday: overall.dueToday,
      upcoming: overall.upcoming,
      openCount: overall.openCount,
      myOverdue: mine.overdue,
      myDueToday: mine.dueToday,
      myUpcoming: mine.upcoming,
      attentionCount: overall.overdue + overall.dueToday,
    });
  })
);

/**
 * Searchable, filterable enquiry listing with role-scoped visibility and follow-up KPIs.
 */
enquiriesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = enquiryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid enquiry filter parameters.', parsed.error.flatten());
    }
    const filters = parsed.data;
    const supabase = getSupabaseAdmin();
    const isElevated = req.authUser!.role === 'owner' || req.authUser!.role === 'manager';

    const sortCol = ALLOWED_SORT_COLUMNS[filters.sortBy] ?? 'created_at';
    const ascending = filters.sortDir === 'asc';
    const offset = (filters.page - 1) * filters.pageSize;

    // Apply the exact same filters to both the summary query and the paginated data query
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyCommonFilters = (q: any) => {
      let next = q;
      if (!isElevated) {
        next = next.eq('assigned_employee_id', req.authUser!.id);
      } else if (filters.assignedEmployeeId) {
        next = next.eq('assigned_employee_id', filters.assignedEmployeeId);
      }

      if (filters.status) {
        next = next.eq('status', filters.status);
      }

      if (filters.destination) {
        const destSafe = escapePostgrestSearch(filters.destination);
        if (destSafe) {
          next = next.ilike('interested_destination', `%${destSafe}%`);
        }
      }

      if (filters.packageId) {
        next = next.eq('interested_package_id', filters.packageId);
      }

      if (filters.departureId) {
        next = next.eq('interested_departure_id', filters.departureId);
      }

      if (filters.search) {
        const safe = escapePostgrestSearch(filters.search);
        const digitSearch = normalizeMobileForMatch(filters.search);
        const parts: string[] = [];
        if (safe) {
          parts.push(`enquiry_code.ilike.%${safe}%`);
          parts.push(`full_name.ilike.%${safe}%`);
          parts.push(`mobile_number.ilike.%${safe}%`);
        }
        if (digitSearch) {
          parts.push(`mobile_digits.ilike.%${digitSearch}%`);
        }
        if (parts.length > 0) {
          next = next.or(parts.join(','));
        }
      }

      return next;
    };

    const summaryQuery = applyCommonFilters(supabase.from('enquiries').select('status'));
    const dataQuery = applyCommonFilters(supabase.from('enquiries').select('*', { count: 'exact' }))
      .order(sortCol, { ascending, nullsFirst: false })
      .range(offset, offset + filters.pageSize - 1);

    const [{ data: summaryRows, error: sumErr }, { data: rows, count, error }] = await Promise.all([
      summaryQuery,
      dataQuery,
    ]);

    if (sumErr) throw sumErr;
    if (error) throw error;

    const typedRows = (rows ?? []) as EnquiryRow[];
    const empMap = await loadEmployeeMap(typedRows.map((r) => r.assigned_employee_id));
    const summary = summarizeEnquiryStatuses((summaryRows ?? []) as Array<{ status: string }>);

    res.json({
      enquiries: typedRows.map((r) => mapEnquiryDto(r, empMap)),
      total: count ?? 0,
      page: filters.page,
      pageSize: filters.pageSize,
      summary,
    });
  })
);

/**
 * Resolves and validates a package departure batch against the selected package.
 */
async function resolveDepartureBatch(
  packageId: string | null,
  departureId: string | null
): Promise<{
  interestedDepartureId: string | null;
  expectedTravelDate: string | null;
  expectedTravelEndDate: string | null;
}> {
  if (!departureId) {
    return {
      interestedDepartureId: null,
      expectedTravelDate: null,
      expectedTravelEndDate: null,
    };
  }
  if (!packageId) {
    throw new AppError(
      400,
      'PACKAGE_REQUIRED_FOR_BATCH',
      'Select a package before selecting a travel batch.'
    );
  }
  const supabase = getSupabaseAdmin();
  const { data: dep, error } = await supabase
    .from('package_departures')
    .select('id, package_id, start_date, end_date, is_active')
    .eq('id', departureId)
    .single();

  if (error || !dep || !dep.is_active) {
    throw new AppError(404, 'DEPARTURE_NOT_FOUND', 'Selected travel batch was not found.');
  }
  if (dep.package_id !== packageId) {
    throw new AppError(
      400,
      'DEPARTURE_MISMATCH',
      'Selected travel batch does not belong to the chosen package.'
    );
  }

  return {
    interestedDepartureId: String(dep.id),
    expectedTravelDate: String(dep.start_date),
    expectedTravelEndDate: String(dep.end_date),
  };
}

/**
 * Create a new enquiry.
 * Assigned employee is ALWAYS set server-side to the authenticated caller so
 * ownership cannot be spoofed.
 */
enquiriesRouter.post(
  '/',
  validateBody(createEnquirySchema),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      fullName?: string | null;
      mobileNumber?: string | null;
      interestedDestination?: string | null;
      interestedPackageId?: string | null;
      interestedDepartureId?: string | null;
      numberOfPersons?: number | null;
      enquirySource?: string | null;
      nextFollowUpDate?: string | null;
      notes?: string;
      status: EnquiryStatus;
    };

    const supabase = getSupabaseAdmin();

    // Use the explicitly validated status (Follow-up, Interested, Converted, or Lost)
    const initialStatus: EnquiryStatus = body.status;

    let pkgNameSnapshot: string | null = null;
    let destination = body.interestedDestination ?? null;
    if (body.interestedPackageId) {
      const { data: pkg, error: pkgErr } = await supabase
        .from('packages')
        .select('id, name, destination')
        .eq('id', body.interestedPackageId)
        .single();
      if (pkgErr || !pkg) {
        throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Selected package was not found.');
      }
      pkgNameSnapshot = String(pkg.name);
      if (!destination && pkg.destination) {
        destination = String(pkg.destination);
      }
    }

    const batch = await resolveDepartureBatch(
      body.interestedPackageId ?? null,
      body.interestedDepartureId ?? null
    );

    const mobileDigits = normalizeMobileForMatch(body.mobileNumber);
    const nextFollowUpDate = isTerminalEnquiryStatus(initialStatus)
      ? null
      : (body.nextFollowUpDate ?? null);

    const { data: created, error } = await supabase
      .from('enquiries')
      .insert({
        full_name: body.fullName ?? null,
        mobile_number: body.mobileNumber ?? null,
        mobile_digits: mobileDigits,
        interested_destination: destination,
        interested_package_id: body.interestedPackageId ?? null,
        interested_package_name_snapshot: pkgNameSnapshot,
        interested_departure_id: batch.interestedDepartureId,
        number_of_persons: body.numberOfPersons ?? null,
        expected_travel_date: batch.expectedTravelDate,
        expected_travel_end_date: batch.expectedTravelEndDate,
        enquiry_source: body.enquirySource ?? null,
        notes: body.notes ?? '',
        status: initialStatus,
        next_follow_up_date: nextFollowUpDate,
        assigned_employee_id: req.authUser!.id,
        created_by: req.authUser!.id,
        updated_by: req.authUser!.id,
      })
      .select('*')
      .single();

    if (error || !created) {
      throw error ?? new AppError(500, 'ENQUIRY_CREATE_FAILED', 'Unable to save enquiry.');
    }

    const row = created as EnquiryRow;
    const duplicates = await findDuplicatesByMobile(row.mobile_number, req.authUser!, row.id);

    await Promise.all([
      supabase.from('enquiry_activities').insert({
        enquiry_id: row.id,
        actor_id: req.authUser!.id,
        activity_type: 'created',
        summary: `Enquiry ${row.enquiry_code} created by ${req.authUser!.fullName} with status ${ENQUIRY_STATUS_LABELS[initialStatus]}.`,
        metadata: { status: initialStatus, source: body.enquirySource ?? null },
      }),
      writeAuditLog({
        actor: req.authUser!,
        action: 'ENQUIRY_CREATED',
        entityType: 'enquiry',
        entityId: row.id,
        newValues: {
          enquiryCode: row.enquiry_code,
          status: row.status,
          interestedDestination: row.interested_destination,
          interestedPackageId: row.interested_package_id,
          nextFollowUpDate: row.next_follow_up_date,
          assignedEmployeeId: row.assigned_employee_id,
        },
      }),
    ]);

    const empMap = await loadEmployeeMap([row.assigned_employee_id]);
    res.status(201).json({
      enquiry: mapEnquiryDto(row, empMap),
      duplicates,
    });
  })
);

/**
 * Fetch a single enquiry with activity history, notes, and duplicate matches.
 */
enquiriesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const enquiryId = parseUuidParam(req.params.id, 'enquiryId');
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('enquiries')
      .select('*')
      .eq('id', enquiryId)
      .single();

    if (error || !data) {
      throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found.');
    }

    const row = data as EnquiryRow;
    if (!canAccessEnquiry(req.authUser!, row)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this enquiry.');
    }

    const [{ data: activities }, duplicates] = await Promise.all([
      supabase
        .from('enquiry_activities')
        .select('id, actor_id, activity_type, summary, metadata, created_at')
        .eq('enquiry_id', enquiryId)
        .order('created_at', { ascending: false })
        .limit(200),
      findDuplicatesByMobile(row.mobile_number, req.authUser!, enquiryId),
    ]);

    let convertedBookingCode: string | null = null;
    if (row.converted_booking_id) {
      const { data: b } = await supabase
        .from('bookings')
        .select('booking_code')
        .eq('id', row.converted_booking_id)
        .maybeSingle();
      convertedBookingCode = (b?.booking_code as string | undefined) ?? null;
    }

    const actorIds = [
      row.assigned_employee_id,
      ...(activities ?? []).map((a) => String(a.actor_id ?? '')),
    ];
    const empMap = await loadEmployeeMap(actorIds);

    res.json({
      enquiry: {
        ...mapEnquiryDto(row, empMap),
        convertedBookingCode,
      },
      activities: (activities ?? []).map((a) => ({
        id: a.id,
        activityType: a.activity_type,
        summary: a.summary,
        metadata: a.metadata,
        actorName: empMap.get(String(a.actor_id ?? ''))?.fullName ?? 'System',
        createdAt: a.created_at,
      })),
      duplicates,
    });
  })
);

/**
 * Update enquiry details, pipeline status, next follow-up date, or (Owner/Manager only) reassignment.
 */
enquiriesRouter.patch(
  '/:id',
  validateBody(updateEnquirySchema),
  asyncHandler(async (req, res) => {
    const enquiryId = parseUuidParam(req.params.id, 'enquiryId');
    const body = req.body as {
      fullName?: string | null;
      mobileNumber?: string | null;
      interestedDestination?: string | null;
      interestedPackageId?: string | null;
      interestedDepartureId?: string | null;
      numberOfPersons?: number | null;
      enquirySource?: string | null;
      nextFollowUpDate?: string | null;
      notes?: string;
      status?: EnquiryStatus;
      assignedEmployeeId?: string;
    };

    const supabase = getSupabaseAdmin();
    const { data: existingData, error: fetchErr } = await supabase
      .from('enquiries')
      .select('*')
      .eq('id', enquiryId)
      .single();

    if (fetchErr || !existingData) {
      throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found.');
    }

    const existing = existingData as EnquiryRow;
    if (!canAccessEnquiry(req.authUser!, existing)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to update this enquiry.');
    }

    // Protect employee assignment field: only Owner/Manager may reassign
    if (
      body.assignedEmployeeId !== undefined &&
      body.assignedEmployeeId !== existing.assigned_employee_id
    ) {
      if (!canReassignEnquiry(req.authUser!)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only an Owner or Manager can reassign an enquiry.'
        );
      }
      const { data: targetEmp } = await supabase
        .from('profiles')
        .select('id, full_name, is_active')
        .eq('id', body.assignedEmployeeId)
        .eq('is_active', true)
        .maybeSingle();
      if (!targetEmp) {
        throw new AppError(400, 'EMPLOYEE_NOT_FOUND', 'Selected employee not found or inactive.');
      }
    }

    const updates: Record<string, unknown> = {
      updated_by: req.authUser!.id,
    };
    const activityEntries: Array<{
      activity_type: string;
      summary: string;
      metadata?: Record<string, unknown>;
    }> = [];

    if (body.fullName !== undefined) updates.full_name = body.fullName;
    if (body.mobileNumber !== undefined) {
      updates.mobile_number = body.mobileNumber;
      updates.mobile_digits = normalizeMobileForMatch(body.mobileNumber);
    }
    if (body.interestedDestination !== undefined) {
      updates.interested_destination = body.interestedDestination;
    }
    const effectivePackageId =
      body.interestedPackageId !== undefined
        ? body.interestedPackageId
        : existing.interested_package_id;

    if (body.interestedPackageId !== undefined) {
      if (body.interestedPackageId === null) {
        updates.interested_package_id = null;
        updates.interested_package_name_snapshot = null;
      } else {
        const { data: pkg, error: pkgErr } = await supabase
          .from('packages')
          .select('id, name, destination')
          .eq('id', body.interestedPackageId)
          .single();
        if (pkgErr || !pkg) {
          throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Selected package was not found.');
        }
        updates.interested_package_id = pkg.id;
        updates.interested_package_name_snapshot = pkg.name;
        if (body.interestedDestination === undefined && !existing.interested_destination && pkg.destination) {
          updates.interested_destination = pkg.destination;
        }
      }
      // If package changed and caller didn't provide a new batch, reset previous batch
      if (
        body.interestedPackageId !== existing.interested_package_id &&
        body.interestedDepartureId === undefined
      ) {
        updates.interested_departure_id = null;
        updates.expected_travel_date = null;
        updates.expected_travel_end_date = null;
      }
    }

    if (body.interestedDepartureId !== undefined) {
      const batch = await resolveDepartureBatch(effectivePackageId, body.interestedDepartureId);
      updates.interested_departure_id = batch.interestedDepartureId;
      updates.expected_travel_date = batch.expectedTravelDate;
      updates.expected_travel_end_date = batch.expectedTravelEndDate;
    }

    if (body.numberOfPersons !== undefined) updates.number_of_persons = body.numberOfPersons;
    if (body.enquirySource !== undefined) updates.enquiry_source = body.enquirySource;
    if (body.notes !== undefined) updates.notes = body.notes;

    const nextStatus = body.status ?? existing.status;
    if (body.status !== undefined && body.status !== existing.status) {
      updates.status = body.status;
      activityEntries.push({
        activity_type: 'status_changed',
        summary: `Status changed from ${ENQUIRY_STATUS_LABELS[existing.status]} to ${ENQUIRY_STATUS_LABELS[body.status]}.`,
        metadata: { from: existing.status, to: body.status },
      });
    }

    if (isTerminalEnquiryStatus(nextStatus)) {
      if (existing.next_follow_up_date !== null || body.nextFollowUpDate) {
        updates.next_follow_up_date = null;
        activityEntries.push({
          activity_type: 'follow_up_updated',
          summary: `Follow-up reminders stopped (${ENQUIRY_STATUS_LABELS[nextStatus]}).`,
          metadata: { previousDate: existing.next_follow_up_date, nextDate: null },
        });
      }
    } else if (body.nextFollowUpDate !== undefined && body.nextFollowUpDate !== existing.next_follow_up_date) {
      updates.next_follow_up_date = body.nextFollowUpDate;
      activityEntries.push({
        activity_type: 'follow_up_updated',
        summary: body.nextFollowUpDate
          ? `Next follow-up set to ${body.nextFollowUpDate}.`
          : 'Next follow-up date cleared.',
        metadata: {
          previousDate: existing.next_follow_up_date,
          nextDate: body.nextFollowUpDate,
        },
      });
    }

    if (
      body.assignedEmployeeId !== undefined &&
      body.assignedEmployeeId !== existing.assigned_employee_id
    ) {
      updates.assigned_employee_id = body.assignedEmployeeId;
      const empMap = await loadEmployeeMap([existing.assigned_employee_id, body.assignedEmployeeId]);
      const nextName = empMap.get(body.assignedEmployeeId)?.fullName ?? 'Employee';
      activityEntries.push({
        activity_type: 'reassigned',
        summary: `Reassigned to ${nextName}.`,
        metadata: {
          fromEmployeeId: existing.assigned_employee_id,
          toEmployeeId: body.assignedEmployeeId,
        },
      });
    }

    const { data: updatedData, error: updateErr } = await supabase
      .from('enquiries')
      .update(updates)
      .eq('id', enquiryId)
      .select('*')
      .single();

    if (updateErr || !updatedData) {
      throw updateErr ?? new AppError(500, 'ENQUIRY_UPDATE_FAILED', 'Unable to update enquiry.');
    }

    if (activityEntries.length === 0) {
      activityEntries.push({
        activity_type: 'updated',
        summary: `Enquiry details updated by ${req.authUser!.fullName}.`,
      });
    }

    await Promise.all([
      supabase.from('enquiry_activities').insert(
        activityEntries.map((a) => ({
          enquiry_id: enquiryId,
          actor_id: req.authUser!.id,
          activity_type: a.activity_type,
          summary: a.summary,
          metadata: a.metadata ?? null,
        }))
      ),
      writeAuditLog({
        actor: req.authUser!,
        action:
          body.status !== undefined && body.status !== existing.status
            ? 'ENQUIRY_STATUS_CHANGED'
            : body.assignedEmployeeId !== undefined &&
                body.assignedEmployeeId !== existing.assigned_employee_id
              ? 'ENQUIRY_REASSIGNED'
              : 'ENQUIRY_UPDATED',
        entityType: 'enquiry',
        entityId: enquiryId,
        oldValues: {
          status: existing.status,
          nextFollowUpDate: existing.next_follow_up_date,
          assignedEmployeeId: existing.assigned_employee_id,
        },
        newValues: updates,
      }),
    ]);

    const updated = updatedData as EnquiryRow;
    const empMap = await loadEmployeeMap([updated.assigned_employee_id]);
    res.json({ enquiry: mapEnquiryDto(updated, empMap) });
  })
);

/**
 * Append a note to the enquiry activity timeline.
 */
enquiriesRouter.post(
  '/:id/notes',
  validateBody(enquiryNoteSchema),
  asyncHandler(async (req, res) => {
    const enquiryId = parseUuidParam(req.params.id, 'enquiryId');
    const { note } = req.body as { note: string };
    const supabase = getSupabaseAdmin();

    const { data: existing, error: fetchErr } = await supabase
      .from('enquiries')
      .select('id, assigned_employee_id')
      .eq('id', enquiryId)
      .single();

    if (fetchErr || !existing) {
      throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found.');
    }
    if (!canAccessEnquiry(req.authUser!, existing as { assigned_employee_id: string | null })) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to add notes to this enquiry.');
    }

    const { data: created, error } = await supabase
      .from('enquiry_activities')
      .insert({
        enquiry_id: enquiryId,
        actor_id: req.authUser!.id,
        activity_type: 'note',
        summary: note,
      })
      .select('id, activity_type, summary, metadata, created_at')
      .single();

    if (error || !created) throw error ?? new AppError(500, 'NOTE_FAILED', 'Unable to save note.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'ENQUIRY_NOTE_ADDED',
      entityType: 'enquiry',
      entityId: enquiryId,
      newValues: { noteLength: note.length },
    });

    res.status(201).json({
      activity: {
        id: created.id,
        activityType: created.activity_type,
        summary: created.summary,
        metadata: created.metadata,
        actorName: req.authUser!.fullName,
        createdAt: created.created_at,
      },
    });
  })
);

/**
 * Permanently delete an enquiry (Owner and Manager only).
 */
enquiriesRouter.delete(
  '/:id',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const enquiryId = parseUuidParam(req.params.id, 'enquiryId');
    const supabase = getSupabaseAdmin();

    const { data: existing, error: fetchErr } = await supabase
      .from('enquiries')
      .select('id, enquiry_code, full_name, status')
      .eq('id', enquiryId)
      .single();

    if (fetchErr || !existing) {
      throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found.');
    }

    const { error } = await supabase.from('enquiries').delete().eq('id', enquiryId);
    if (error) throw error;

    await writeAuditLog({
      actor: req.authUser!,
      action: 'ENQUIRY_DELETED',
      entityType: 'enquiry',
      entityId: enquiryId,
      oldValues: existing,
    });

    res.json({ message: 'Enquiry deleted.' });
  })
);
