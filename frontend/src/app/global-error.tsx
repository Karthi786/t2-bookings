'use client';

import React, { useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
      Sentry.captureException(error);
    }
  }, [error]);

  return (
    <html lang="en">
      <body className="min-h-screen flex items-center justify-center bg-[#f3f4f6] px-4 text-neutral-900">
        <div className="max-w-md w-full rounded-lg border border-neutral-200 bg-white p-6 text-center space-y-4">
          <h1 className="text-xl font-bold text-neutral-900">Something went wrong</h1>
          <p className="text-sm text-neutral-600">
            An unexpected error occurred. Try reloading the page.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center justify-center rounded-md bg-[#e51a35] px-4 py-2 text-sm font-medium text-white hover:bg-[#d1142d]"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
