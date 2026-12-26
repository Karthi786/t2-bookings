import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  ENQUIRY_STATUSES,
  canAccessEnquiry,
  canReassignEnquiry,
  classifyFollowUp,
  isTerminalEnquiryStatus,
  normalizeMobileForMatch,
  summarizeEnquiryFollowUps,
  summarizeEnquiryStatuses,
} from '../lib/enquiryHelpers';
import {
  createCustomerWithBookingSchema,
  createEnquirySchema,
  enquiryNoteSchema,
  enquiryQuerySchema,
  updateEnquirySchema,
} from '../validators/schemas';
import { requireAuth, requireRole } from '../middleware/auth';
import type { AuthUser } from '../types/domain';

const ownerUser: AuthUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'owner@example.com',
  fullName: 'Owner',
  role: 'owner',
  isActive: true,
};

const managerUser: AuthUser = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'manager@example.com',
  fullName: 'Manager',
  role: 'manager',
  isActive: true,
};

const teamA: AuthUser = {
  id: '33333333-3333-4333-8333-333333333333',
  email: 'teama@example.com',
  fullName: 'Team A',
  role: 'team',
  isActive: true,
};

const teamB: AuthUser = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'teamb@example.com',
  fullName: 'Team B',
  role: 'team',
  isActive: true,
};

test('enquiry pipeline has strictly four allowed statuses without new', () => {
  assert.deepEqual(ENQUIRY_STATUSES, ['follow_up', 'interested', 'converted', 'lost']);
  assert.equal(createEnquirySchema.safeParse({ status: 'new' }).success, false);
  assert.equal(updateEnquirySchema.safeParse({ status: 'new' }).success, false);
  assert.equal(createEnquirySchema.safeParse({ status: 'qualified' }).success, false);
  assert.equal(updateEnquirySchema.safeParse({ status: 'archived' }).success, false);
});

test('createEnquirySchema requires status explicitly and blocks ownership spoofing', () => {
  // Missing status MUST fail (no silent default)
  const missingStatus = createEnquirySchema.safeParse({});
  assert.equal(missingStatus.success, false);

  const validMinimal = createEnquirySchema.safeParse({ status: 'follow_up' });
  assert.equal(validMinimal.success, true);

  const validFull = createEnquirySchema.safeParse({
    fullName: 'Arun Kumar',
    mobileNumber: '+91 98765 43210',
    interestedDestination: 'Ladakh',
    interestedPackageId: '55555555-5555-4555-8555-555555555555',
    interestedDepartureId: '66666666-6666-4666-8666-666666666666',
    numberOfPersons: 4,
    enquirySource: 'whatsapp',
    nextFollowUpDate: '2026-12-30',
    notes: 'Prefers Bike category',
    status: 'follow_up',
  });
  assert.equal(validFull.success, true);

  // Manual unrelated travel date cannot be injected directly
  const manualDateRejected = createEnquirySchema.safeParse({
    fullName: 'Manual Date',
    status: 'interested',
    expectedTravelDate: '2027-02-10',
  });
  assert.equal(manualDateRejected.success, false);

  // Strict schema rejects caller attempting to spoof assignedEmployeeId / createdBy
  const spoofAttempt = createEnquirySchema.safeParse({
    fullName: 'Spoof Lead',
    status: 'follow_up',
    assignedEmployeeId: ownerUser.id,
  });
  assert.equal(spoofAttempt.success, false);

  const spoofCreatedBy = createEnquirySchema.safeParse({
    fullName: 'Spoof Lead',
    status: 'follow_up',
    createdBy: ownerUser.id,
  });
  assert.equal(spoofCreatedBy.success, false);
});

test('updateEnquirySchema and enquiryNoteSchema enforce strict bounds', () => {
  assert.equal(updateEnquirySchema.safeParse({ status: 'interested' }).success, true);
  assert.equal(updateEnquirySchema.safeParse({ nextFollowUpDate: '2026-12-31' }).success, true);
  assert.equal(updateEnquirySchema.safeParse({ nextFollowUpDate: 'not-a-date' }).success, false);
  assert.equal(updateEnquirySchema.safeParse({ unknownField: 'x' }).success, false);

  assert.equal(enquiryNoteSchema.safeParse({ note: 'Called customer, asked for quote' }).success, true);
  assert.equal(enquiryNoteSchema.safeParse({ note: '   ' }).success, false);
  assert.equal(enquiryNoteSchema.safeParse({ note: 'a'.repeat(2001) }).success, false);
});

test('follow-up reminders classify overdue, due today, upcoming, and stop on terminal states', () => {
  const now = new Date('2026-12-26T06:30:00Z');

  assert.equal(classifyFollowUp('follow_up', '2026-12-25', now), 'overdue');
  assert.equal(classifyFollowUp('follow_up', '2026-12-26', now), 'due_today');
  assert.equal(classifyFollowUp('interested', '2026-12-29', now), 'upcoming');
  assert.equal(classifyFollowUp('follow_up', null, now), 'none');

  assert.equal(classifyFollowUp('converted', '2026-12-20', now), 'stopped');
  assert.equal(classifyFollowUp('lost', '2026-12-26', now), 'stopped');
  assert.equal(isTerminalEnquiryStatus('converted'), true);
  assert.equal(isTerminalEnquiryStatus('lost'), true);
  assert.equal(isTerminalEnquiryStatus('interested'), false);

  const summary = summarizeEnquiryFollowUps(
    [
      { status: 'follow_up', next_follow_up_date: '2026-12-20' },
      { status: 'follow_up', next_follow_up_date: '2026-12-26' },
      { status: 'interested', next_follow_up_date: '2027-01-05' },
      { status: 'follow_up', next_follow_up_date: null },
      { status: 'converted', next_follow_up_date: '2026-12-10' },
      { status: 'lost', next_follow_up_date: '2026-12-10' },
    ],
    now
  );

  assert.deepEqual(summary, {
    overdue: 1,
    dueToday: 1,
    upcoming: 1,
    openCount: 4,
    convertedCount: 1,
    lostCount: 1,
  });
});

test('duplicate mobile detection normalizes formatting and country codes', () => {
  assert.equal(normalizeMobileForMatch('+91 98765-43210'), '9876543210');
  assert.equal(normalizeMobileForMatch('9876543210'), '9876543210');
  assert.equal(normalizeMobileForMatch('09876543210'), '9876543210');
  assert.equal(normalizeMobileForMatch('12345'), null);
  assert.equal(normalizeMobileForMatch(''), null);
});

test('RBAC prevents cross-employee IDOR and protects assignment', () => {
  const ownedByTeamA = { assigned_employee_id: teamA.id };

  assert.equal(canAccessEnquiry(ownerUser, ownedByTeamA), true);
  assert.equal(canAccessEnquiry(managerUser, ownedByTeamA), true);
  assert.equal(canAccessEnquiry(teamA, ownedByTeamA), true);
  assert.equal(canAccessEnquiry(teamB, ownedByTeamA), false);

  assert.equal(canReassignEnquiry(ownerUser), true);
  assert.equal(canReassignEnquiry(managerUser), true);
  assert.equal(canReassignEnquiry(teamA), false);
});

test('createCustomerWithBookingSchema accepts optional enquiryId UUID for conversion', () => {
  const valid = createCustomerWithBookingSchema.safeParse({
    enquiryId: '55555555-5555-4555-8555-555555555555',
    customer: { fullName: 'Converted Lead' },
    booking: { bookingStatus: 'confirmed', programStatus: 'upcoming' },
  });
  assert.equal(valid.success, true);

  const invalid = createCustomerWithBookingSchema.safeParse({
    enquiryId: 'not-a-uuid',
    customer: {},
    booking: { bookingStatus: 'draft', programStatus: 'upcoming' },
  });
  assert.equal(invalid.success, false);
});

test('summarizeEnquiryStatuses computes Follow-ups, Interested, Converted, and Lost counts', () => {
  const counts = summarizeEnquiryStatuses([
    { status: 'follow_up' },
    { status: 'follow_up' },
    { status: 'interested' },
    { status: 'converted' },
    { status: 'converted' },
    { status: 'lost' },
  ]);
  assert.deepEqual(counts, {
    followUpCount: 2,
    interestedCount: 1,
    convertedCount: 2,
    lostCount: 1,
    totalCount: 6,
  });
});

test('enquiryQuerySchema restricts sort columns and filter parameters', () => {
  assert.equal(
    enquiryQuerySchema.safeParse({
      sortBy: 'next_follow_up_date',
      status: 'follow_up',
      destination: 'Ladakh',
      packageId: '55555555-5555-4555-8555-555555555555',
      departureId: '66666666-6666-4666-8666-666666666666',
    }).success,
    true
  );
  assert.equal(enquiryQuerySchema.safeParse({ sortBy: 'id; DROP TABLE enquiries;--' }).success, false);
  assert.equal(enquiryQuerySchema.safeParse({ dateFrom: '2026-12-01' }).success, false);
  assert.equal(enquiryQuerySchema.safeParse({ dateTo: '2026-12-31' }).success, false);
});

test('requireAuth and requireRole deny unauthenticated and unauthorized callers', async () => {
  let capturedErr: { statusCode?: number } | null = null;
  await requireAuth(
    { headers: {} } as Request,
    {} as Response,
    (err?: unknown) => {
      capturedErr = err as { statusCode?: number };
    }
  );
  assert.equal(capturedErr?.statusCode, 401);

  let roleErr: { statusCode?: number } | null = null;
  requireRole('owner', 'manager')(
    { authUser: teamA } as Request,
    {} as Response,
    (err?: unknown) => {
      roleErr = err as { statusCode?: number };
    }
  );
  assert.equal(roleErr?.statusCode, 403);

  let managerErr: unknown = 'sentinel';
  requireRole('owner', 'manager')(
    { authUser: managerUser } as Request,
    {} as Response,
    (err?: unknown) => {
      managerErr = err;
    }
  );
  assert.equal(managerErr, undefined);
});
