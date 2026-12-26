const SENSITIVE_KEY_PATTERN =
  /password|pass|token|secret|authorization|cookie|apikey|api_key|service_?role|phone|mobile|whatsapp|email|gstin|transaction_?reference|card|upi|bank/i;

const PHONE_LIKE_PATTERN = /\b(?:\+?\d[\d\s\-()]{8,16}\d)\b/g;

function scrubText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]')
    .replace(PHONE_LIKE_PATTERN, '[PHONE_REDACTED]');
}

function scrubUnknown(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[TRUNCATED]';
  if (typeof value === 'string') return scrubText(value);
  if (Array.isArray(value)) return value.map((item) => scrubUnknown(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[REDACTED]' : scrubUnknown(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function scrubFrontendSentryEvent<T extends Record<string, unknown>>(event: T): T {
  const copy: Record<string, unknown> = { ...event };
  if (copy.request && typeof copy.request === 'object') {
    const req = { ...(copy.request as Record<string, unknown>) };
    delete req.cookies;
    if (req.headers) req.headers = scrubUnknown(req.headers);
    if (req.data !== undefined) req.data = scrubUnknown(req.data);
    copy.request = req;
  }
  if (copy.user && typeof copy.user === 'object') {
    const u = copy.user as Record<string, unknown>;
    copy.user = u.id ? { id: String(u.id) } : undefined;
  }
  if (copy.extra) copy.extra = scrubUnknown(copy.extra);
  if (typeof copy.message === 'string') copy.message = scrubText(copy.message);
  if (copy.exception && typeof copy.exception === 'object') {
    const ex = copy.exception as { values?: Array<{ value?: string }> };
    if (Array.isArray(ex.values)) {
      copy.exception = {
        ...ex,
        values: ex.values.map((v) =>
          typeof v.value === 'string' ? { ...v, value: scrubText(v.value) } : v
        ),
      };
    }
  }
  return copy as T;
}
