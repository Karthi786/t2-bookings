import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeWhatsAppUrl,
  escapePostgrestSearch,
  sanitizeDownloadFilename,
  sanitizeSpreadsheetCell,
  toSafeCsvCell,
} from '../lib/sanitize';
import { computePaymentSummary } from '../services/paymentService';
import { buildCsvBuffer } from '../lib/exportUtils';
import { registerSchema, createCustomerWithBookingSchema } from '../validators/schemas';
import {
  getIstDatePrefix,
  resolveAttendance,
  setAttendanceInNotes,
  stripAttendanceTag,
} from '../lib/bookingHelpers';

test('neutralizes spreadsheet formula injection including leading whitespace and tabs', () => {
  assert.equal(sanitizeSpreadsheetCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeSpreadsheetCell('  =HYPERLINK("https://evil.example")'), "'  =HYPERLINK(\"https://evil.example\")");
  assert.equal(sanitizeSpreadsheetCell('\t+cmd|\' /C calc\'!A0'), "'\t+cmd|' /C calc'!A0");
  assert.equal(sanitizeSpreadsheetCell('-1+2'), "'-1+2");
  assert.equal(sanitizeSpreadsheetCell('@SUM(1,2)'), "'@SUM(1,2)");
  assert.equal(sanitizeSpreadsheetCell('Ladakh Adventure'), 'Ladakh Adventure');
  assert.equal(toSafeCsvCell('=1+1'), `"'=1+1"`);
  assert.equal(toSafeCsvCell('John "Ace" Doe'), '"John ""Ace"" Doe"');
});

test('CSV buffer includes UTF-8 BOM and neutralizes untrusted customer fields', () => {
  const buf = buildCsvBuffer(
    [{ header: 'Name', key: 'name', value: (r: { name: string }) => r.name }],
    [{ name: '  =1+1' }]
  );
  const text = buf.toString('utf8');
  assert.ok(text.startsWith('\uFEFF'));
  assert.ok(text.includes(`"'  =1+1"`));
});

test('escapes PostgREST filter delimiters and wildcards', () => {
  const raw = 'alice,id.eq.1),%_admin\\foo';
  const cleaned = escapePostgrestSearch(raw);
  assert.ok(!cleaned.includes(','));
  assert.ok(!cleaned.includes('('));
  assert.ok(!cleaned.includes(')'));
  assert.ok(!cleaned.includes('%'));
  assert.ok(!cleaned.includes('_'));
  assert.ok(!cleaned.includes('\\'));
});

test('sanitizes download filenames against CRLF and traversal', () => {
  const unsafe = '../../evil\r\nContent-Type: text/html.csv';
  const safe = sanitizeDownloadFilename(unsafe);
  assert.ok(!safe.includes('/'));
  assert.ok(!safe.includes('..'));
  assert.ok(!safe.includes('\r'));
  assert.ok(!safe.includes('\n'));
});

test('builds safe WhatsApp links and rejects invalid phone numbers', () => {
  const url = buildSafeWhatsAppUrl('98765 43210', 'Hello & welcome!');
  assert.equal(url, 'https://wa.me/919876543210?text=Hello%20%26%20welcome!');
  assert.equal(buildSafeWhatsAppUrl('javascript:alert(1)', 'hi'), null);
  assert.equal(buildSafeWhatsAppUrl('123', 'hi'), null);
});

test('computes payment summary accurately in integer paise', () => {
  const summary = computePaymentSummary(35000, [
    { amount: 10000.1, payment_type: 'advance', is_voided: false },
    { amount: 15000.2, payment_type: 'installment', is_voided: false },
    { amount: 5000, payment_type: 'installment', is_voided: true }, // voided ignored
    { amount: 0.3, payment_type: 'refund', is_voided: false },
  ]);
  assert.equal(summary.totalReceived, 25000.3);
  assert.equal(summary.totalRefunded, 0.3);
  assert.equal(summary.netReceived, 25000);
  assert.equal(summary.outstandingBalance, 10000);
  assert.equal(summary.paymentStatus, 'partially_paid');
  assert.equal(summary.paymentCount, 3);

  const paid = computePaymentSummary(25000, [
    { amount: 25000, payment_type: 'final', is_voided: false },
  ]);
  assert.equal(paid.outstandingBalance, 0);
  assert.equal(paid.paymentStatus, 'fully_paid');
});

test('registerSchema rejects role escalation / unknown fields', () => {
  const parsed = registerSchema.safeParse({
    fullName: 'New Employee',
    email: 'emp@example.com',
    password: 'Password123',
    confirmPassword: 'Password123',
    role: 'owner',
  });
  assert.equal(parsed.success, false);
});

test('createCustomerWithBookingSchema allows completely empty customer draft fields', () => {
  const parsed = createCustomerWithBookingSchema.safeParse({
    customer: {},
    booking: { bookingStatus: 'draft', programStatus: 'upcoming' },
    initialPayment: null,
  });
  assert.equal(parsed.success, true);
});

test('formats daily booking ID prefix as DDMMYYYY in IST', () => {
  // 2026-12-19T12:00:00Z -> 2026-12-19 17:30 IST
  const prefix = getIstDatePrefix(new Date('2026-12-19T12:00:00Z'));
  assert.equal(prefix, '19122026');
});

test('auto-marks attendance present on/after start date and allows manual override', () => {
  const now = new Date('2026-12-19T10:00:00Z');
  assert.deepEqual(resolveAttendance('', '2026-12-19', now), {
    attendance: 'present',
    attendanceManual: false,
  });
  assert.deepEqual(resolveAttendance('', '2026-12-25', now), {
    attendance: 'upcoming',
    attendanceManual: false,
  });
  const markedAbsent = setAttendanceInNotes('VIP guest', 'absent');
  assert.deepEqual(resolveAttendance(markedAbsent, '2026-12-19', now), {
    attendance: 'absent',
    attendanceManual: true,
  });
  assert.equal(stripAttendanceTag(markedAbsent), 'VIP guest');
  const markedPresent = setAttendanceInNotes(markedAbsent, 'present');
  assert.deepEqual(resolveAttendance(markedPresent, '2026-12-25', now), {
    attendance: 'present',
    attendanceManual: true,
  });
});
