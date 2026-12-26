import { getIstTodayIso } from './bookingHelpers';
import type { AuthUser } from '../types/domain';

export type EnquiryStatus = 'follow_up' | 'interested' | 'converted' | 'lost';
export type FollowUpBucket = 'overdue' | 'due_today' | 'upcoming' | 'stopped' | 'none';

export const ENQUIRY_STATUSES: readonly EnquiryStatus[] = [
  'follow_up',
  'interested',
  'converted',
  'lost',
] as const;

export const ENQUIRY_STATUS_LABELS: Record<EnquiryStatus, string> = {
  follow_up: 'Follow-up',
  interested: 'Interested',
  converted: 'Converted',
  lost: 'Lost',
};

/**
 * Classifies an enquiry's next follow-up reminder in IST (Asia/Kolkata).
 * Terminal states ('converted' and 'lost') always return 'stopped' so reminders cease.
 */
export function classifyFollowUp(
  status: string,
  nextFollowUpDate: string | null | undefined,
  now: Date = new Date()
): FollowUpBucket {
  if (status === 'converted' || status === 'lost') {
    return 'stopped';
  }
  if (!nextFollowUpDate) {
    return 'none';
  }
  const dateIso = String(nextFollowUpDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
    return 'none';
  }
  const todayIso = getIstTodayIso(now);
  if (dateIso < todayIso) return 'overdue';
  if (dateIso === todayIso) return 'due_today';
  return 'upcoming';
}

/**
 * Extracts normalized digits for duplicate mobile matching.
 * Uses the trailing 10 digits when >= 10 digits exist so "+91 98765 43210"
 * and "9876543210" match reliably.
 */
export function normalizeMobileForMatch(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length < 7) return null;
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/**
 * Enforces Owner/Manager full access vs. Team assigned-enquiry ownership.
 */
export function canAccessEnquiry(
  actor: AuthUser,
  enquiry: { assigned_employee_id: string | null }
): boolean {
  if (actor.role === 'owner' || actor.role === 'manager') return true;
  return enquiry.assigned_employee_id === actor.id;
}

/**
 * Returns true if the actor is allowed to reassign enquiry ownership.
 */
export function canReassignEnquiry(actor: AuthUser): boolean {
  return actor.role === 'owner' || actor.role === 'manager';
}

/**
 * Computes follow-up reminder summary counts across a list of enquiry rows.
 */
export function summarizeEnquiryFollowUps(
  rows: Array<{ status: string; next_follow_up_date: string | null }>,
  now: Date = new Date()
): {
  overdue: number;
  dueToday: number;
  upcoming: number;
  openCount: number;
  convertedCount: number;
  lostCount: number;
} {
  let overdue = 0;
  let dueToday = 0;
  let upcoming = 0;
  let openCount = 0;
  let convertedCount = 0;
  let lostCount = 0;

  for (const row of rows) {
    if (row.status === 'converted') {
      convertedCount += 1;
      continue;
    }
    if (row.status === 'lost') {
      lostCount += 1;
      continue;
    }
    openCount += 1;
    const bucket = classifyFollowUp(row.status, row.next_follow_up_date, now);
    if (bucket === 'overdue') overdue += 1;
    else if (bucket === 'due_today') dueToday += 1;
    else if (bucket === 'upcoming') upcoming += 1;
  }

  return { overdue, dueToday, upcoming, openCount, convertedCount, lostCount };
}

/**
 * Computes the 4 enquiry dashboard status summary counts dynamically.
 */
export function summarizeEnquiryStatuses(
  rows: Array<{ status: string }>
): {
  followUpCount: number;
  interestedCount: number;
  convertedCount: number;
  lostCount: number;
  totalCount: number;
} {
  let followUpCount = 0;
  let interestedCount = 0;
  let convertedCount = 0;
  let lostCount = 0;

  for (const row of rows) {
    if (row.status === 'follow_up') followUpCount += 1;
    else if (row.status === 'interested') interestedCount += 1;
    else if (row.status === 'converted') convertedCount += 1;
    else if (row.status === 'lost') lostCount += 1;
  }

  return {
    followUpCount,
    interestedCount,
    convertedCount,
    lostCount,
    totalCount: rows.length,
  };
}

/**
 * Builds a clean, safe query string for prefilling `/customers/new` from an enquiry.
 * Contains only non-sensitive ID reference — customer details are fetched server-side.
 */
export function isTerminalEnquiryStatus(status: string): boolean {
  return status === 'converted' || status === 'lost';
}
