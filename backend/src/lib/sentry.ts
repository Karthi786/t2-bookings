import * as Sentry from '@sentry/node';
import { getEnv } from '../config/env';

const SENSITIVE_KEY_PATTERN =
  /password|pass|token|secret|authorization|cookie|apikey|api_key|service_?role|phone|mobile|whatsapp|email|gstin|transaction_?reference|card|upi|bank/i;

const PHONE_LIKE_PATTERN = /\b(?:\+?\d[\d\s\-()]{8,16}\d)\b/g;

function scrubString(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]')
    .replace(PHONE_LIKE_PATTERN, '[PHONE_REDACTED]');
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[TRUNCATED]';
  if (typeof value === 'string') return scrubString(value);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[REDACTED]' : scrubValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Pure event scrubber exported for unit testing.
 * Ensures passwords, tokens, service-role keys, emails, phone numbers,
 * and payment fields never reach Sentry.
 */
export function scrubSentryEvent<T extends Record<string, unknown>>(event: T): T {
  const copy: Record<string, unknown> = { ...event };

  if (copy.request && typeof copy.request === 'object') {
    const req = { ...(copy.request as Record<string, unknown>) };
    delete req.cookies;
    if (req.headers && typeof req.headers === 'object') {
      req.headers = scrubValue(req.headers);
    }
    if (req.data !== undefined) {
      req.data = scrubValue(req.data);
    }
    if (typeof req.query_string === 'string') {
      req.query_string = scrubString(req.query_string);
    }
    copy.request = req;
  }

  if (copy.user && typeof copy.user === 'object') {
    const user = copy.user as Record<string, unknown>;
    copy.user = user.id ? { id: String(user.id) } : undefined;
  }

  if (copy.extra && typeof copy.extra === 'object') {
    copy.extra = scrubValue(copy.extra);
  }

  if (copy.message && typeof copy.message === 'string') {
    copy.message = scrubString(copy.message);
  }

  if (copy.exception && typeof copy.exception === 'object') {
    const ex = copy.exception as { values?: Array<{ value?: string }> };
    if (Array.isArray(ex.values)) {
      copy.exception = {
        ...ex,
        values: ex.values.map((v) =>
          typeof v.value === 'string' ? { ...v, value: scrubString(v.value) } : v
        ),
      };
    }
  }

  return copy as T;
}

let sentryEnabled = false;

export function initSentry(): void {
  if (sentryEnabled) return;
  const env = getEnv();
  if (!env.SENTRY_DSN) return;

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV,
    release: env.SENTRY_RELEASE || undefined,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    beforeSend(event) {
      return scrubSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
    },
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.message) {
        breadcrumb.message = scrubString(breadcrumb.message);
      }
      if (breadcrumb.data) {
        breadcrumb.data = scrubValue(breadcrumb.data) as Record<string, unknown>;
      }
      return breadcrumb;
    },
  });
  sentryEnabled = true;
}

export function captureExceptionSafely(
  err: unknown,
  context?: { requestId?: string; method?: string; path?: string }
): void {
  if (!sentryEnabled) return;
  Sentry.withScope((scope) => {
    if (context?.requestId) scope.setTag('request_id', context.requestId);
    if (context?.method) scope.setTag('http.method', context.method);
    if (context?.path) scope.setExtra('path', scrubString(context.path));
    Sentry.captureException(err);
  });
}

export async function flushSentry(timeoutMs = 2000): Promise<void> {
  if (!sentryEnabled) return;
  await Sentry.flush(timeoutMs).catch(() => undefined);
}
