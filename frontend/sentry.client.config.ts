import * as Sentry from '@sentry/nextjs';
import { scrubFrontendSentryEvent } from './src/lib/sentryScrub';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE || undefined,
    tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE || '0.1'),
    beforeSend(event) {
      return scrubFrontendSentryEvent(
        event as unknown as Record<string, unknown>
      ) as unknown as typeof event;
    },
  });
}
