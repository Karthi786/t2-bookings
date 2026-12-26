import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { sanitizeLogValue } from './sanitize';
import { captureExceptionSafely } from './sentry';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = req.requestId ?? 'unknown';

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
        requestId,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'One or more fields are invalid.',
        details: err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
        requestId,
      },
    });
    return;
  }

  // Log safely without sensitive payload dumps or CRLF log injection
  const errName = err instanceof Error ? sanitizeLogValue(err.name) : 'UnknownError';
  const errMsg = err instanceof Error ? sanitizeLogValue(err.message) : 'Unexpected failure';
  console.error(
    JSON.stringify({
      level: 'error',
      requestId: sanitizeLogValue(requestId),
      method: sanitizeLogValue(req.method),
      path: sanitizeLogValue(req.path),
      errorName: errName,
      message: errMsg,
      timestamp: new Date().toISOString(),
    })
  );

  captureExceptionSafely(err, {
    requestId,
    method: req.method,
    path: req.path,
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred. Please try again.',
      requestId,
    },
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} not found.`,
      requestId: req.requestId ?? 'unknown',
    },
  });
}
