import { z } from 'zod';

/**
 * Neutralizes PostgREST filter syntax delimiters and LIKE wildcards before
 * interpolating a caller-supplied search string into `.or()` / `ilike`.
 */
export function escapePostgrestSearch(input: string): string {
  return input
    .trim()
    .slice(0, 120)
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\(),."*':;]/g, ' ')
    .replace(/[%_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Removes control characters (including CR/LF) to prevent log injection.
 */
export function sanitizeLogValue(input: unknown): string {
  return String(input ?? '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .slice(0, 300);
}

/**
 * Integer-paise math to prevent IEEE-754 floating-point rounding drift.
 */
export function toPaise(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new RangeError('Amount must be a finite number');
  }
  return Math.round(amount * 100);
}

export function fromPaise(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

export function roundCurrency(amount: number): number {
  return fromPaise(toPaise(amount));
}

/**
 * Canonical email normalization for dummy/employee login IDs.
 */
export function normalizeEmail(email: string): string {
  return email.trim().normalize('NFKC').toLowerCase();
}

/**
 * Extracts digits only for WhatsApp wa.me links.
 * Returns null if the number has fewer than 7 or more than 15 digits.
 */
export function normalizePhoneDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

/**
 * Strict UUID check helper for route params.
 */
export const uuidSchema = z.string().uuid('Invalid identifier format');

/**
 * Neutralizes spreadsheet formula injection in CSV and XLSX exports.
 * Checks after stripping leading whitespace/control characters so cells like
 * " =HYPERLINK(...)" or "\t+cmd|..." cannot execute on open in Excel/Sheets.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value).replace(/\x00/g, '');
  if (str.length === 0) return '';
  const trimmedStart = str.replace(/^[\s\u00A0\x00-\x1f]+/, '');
  if (
    trimmedStart.startsWith('=') ||
    trimmedStart.startsWith('+') ||
    trimmedStart.startsWith('-') ||
    trimmedStart.startsWith('@') ||
    str.startsWith('\t') ||
    str.startsWith('\r') ||
    str.startsWith('\n')
  ) {
    return `'${str}`;
  }
  return str;
}

/**
 * Encodes one CSV cell value safely per RFC 4180 after formula neutralization.
 */
export function toSafeCsvCell(value: unknown): string {
  const safe = sanitizeSpreadsheetCell(value);
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Strips characters that could cause header injection in Content-Disposition filenames.
 */
export function sanitizeDownloadFilename(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[_.-]+/, '')
    .slice(0, 100) || 't2-adventures-export';
}

/**
 * Validates and builds a safe WhatsApp prefilled message URL (https://wa.me only).
 */
export function buildSafeWhatsAppUrl(phone: string | null | undefined, message: string): string | null {
  const digits = normalizePhoneDigits(phone);
  if (!digits) return null;
  // Normalize 10-digit Indian mobile numbers to +91 if no country code given
  const fullDigits = digits.length === 10 ? `91${digits}` : digits;
  const encodedText = encodeURIComponent(message.slice(0, 3500));
  return `https://wa.me/${fullDigits}?text=${encodedText}`;
}
