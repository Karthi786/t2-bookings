import type { SupabaseClient } from '@supabase/supabase-js';

export type AttendanceState = 'present' | 'absent' | 'upcoming';

/**
 * Returns today's date string (YYYY-MM-DD) in Asia/Kolkata (IST).
 */
export function getIstTodayIso(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

/**
 * Returns DDMMYYYY prefix in IST (e.g. 19122026).
 */
export function getIstDatePrefix(now: Date = new Date()): string {
  const iso = getIstTodayIso(now); // YYYY-MM-DD
  const [yyyy, mm, dd] = iso.split('-');
  return `${dd}${mm}${yyyy}`;
}

/**
 * Generates the next booking ID in DDMMYYYY### format (e.g. 19122026001 .. 19122026999).
 */
export async function generateNextDailyBookingCode(
  supabase: SupabaseClient,
  now: Date = new Date()
): Promise<string> {
  const prefix = getIstDatePrefix(now);
  const { data, error } = await supabase
    .from('bookings')
    .select('booking_code')
    .like('booking_code', `${prefix}%`)
    .order('booking_code', { ascending: false })
    .limit(50);

  if (error) throw error;

  let maxSeq = 0;
  for (const row of data ?? []) {
    const code = String(row.booking_code ?? '');
    if (code.startsWith(prefix) && code.length === prefix.length + 3) {
      const suffix = Number(code.slice(prefix.length));
      if (Number.isInteger(suffix) && suffix >= 0 && suffix <= 999 && suffix > maxSeq) {
        maxSeq = suffix;
      }
    }
  }

  const nextSeq = Math.min(999, maxSeq + 1);
  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

const ATTENDANCE_TAG_REGEX = /\[ATTENDANCE:(present|absent)\]/i;

/**
 * Resolves effective attendance for a booking:
 * 1. Manual override stored in internal_notes (`[ATTENDANCE:present]` / `[ATTENDANCE:absent]`) always wins.
 * 2. Otherwise, if travel start date <= today (IST), automatically defaults to 'present'.
 * 3. Before the travel start date (or if no start date set), returns 'upcoming'.
 */
export function resolveAttendance(
  internalNotes: string | null | undefined,
  travelStart: string | null | undefined,
  now: Date = new Date()
): { attendance: AttendanceState; attendanceManual: boolean } {
  const raw = String(internalNotes ?? '');
  const match = raw.match(ATTENDANCE_TAG_REGEX);
  if (match && match[1]) {
    const val = match[1].toLowerCase() === 'absent' ? 'absent' : 'present';
    return { attendance: val, attendanceManual: true };
  }

  if (travelStart) {
    const todayIso = getIstTodayIso(now);
    const startIso = travelStart.slice(0, 10);
    if (startIso <= todayIso) {
      return { attendance: 'present', attendanceManual: false };
    }
  }

  return { attendance: 'upcoming', attendanceManual: false };
}

/**
 * Sets or replaces the attendance override marker inside internal_notes without losing user text.
 */
export function setAttendanceInNotes(
  existingNotes: string | null | undefined,
  status: 'present' | 'absent'
): string {
  const cleaned = String(existingNotes ?? '')
    .replace(ATTENDANCE_TAG_REGEX, '')
    .trim();
  const tag = `[ATTENDANCE:${status}]`;
  return cleaned ? `${cleaned}\n${tag}` : tag;
}

/**
 * Strips internal attendance metadata tags before showing notes to users.
 */
export function stripAttendanceTag(notes: string | null | undefined): string {
  return String(notes ?? '')
    .replace(ATTENDANCE_TAG_REGEX, '')
    .trim();
}
