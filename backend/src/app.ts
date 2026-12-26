import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getEnv } from './config/env';
import { errorHandler, notFoundHandler } from './lib/errors';
import { getRedisClient } from './lib/redis';
import { initSentry } from './lib/sentry';
import { getSupabaseAdmin } from './lib/supabase';
import { HybridRateLimitStore } from './lib/rateLimitStore';
import { sanitizeLogValue } from './lib/sanitize';
import { authRouter } from './routes/auth';
import { adminRouter } from './routes/admin';
import { dashboardRouter } from './routes/dashboard';
import { packagesRouter } from './routes/packages';
import { customersRouter } from './routes/customers';
import { bookingsRouter } from './routes/bookings';
import { paymentsRouter } from './routes/payments';
import { gstRouter } from './routes/gst';
import { communicationsRouter } from './routes/communications';
import { receiptsRouter } from './routes/receipts';
import { exportsRouter } from './routes/exports';
import { auditRouter } from './routes/audit';
import { enquiriesRouter } from './routes/enquiries';

export function createApp() {
  const env = getEnv();
  initSentry();
  // Initialize reusable Redis/Valkey client if REDIS_URL is configured
  getRedisClient();
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  // Assign request correlation ID + performance timing + 25s timeout
  app.use((req, res, next) => {
    const reqId = crypto.randomUUID();
    const startMs = Date.now();
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    res.setHeader('Cache-Control', 'no-store');

    res.setTimeout(25_000, () => {
      if (!res.headersSent) {
        res.status(504).json({
          error: {
            code: 'REQUEST_TIMEOUT',
            message: 'The request took too long to complete. Please try again.',
            requestId: reqId,
          },
        });
      }
    });

    res.on('finish', () => {
      const durationMs = Date.now() - startMs;
      if (durationMs >= 500 || res.statusCode >= 500) {
        console.info(
          JSON.stringify({
            level: res.statusCode >= 500 ? 'warn' : 'info',
            event: 'http_request',
            requestId: reqId,
            method: req.method,
            path: sanitizeLogValue(req.path),
            status: res.statusCode,
            durationMs,
          })
        );
      }
    });

    next();
  });

  // Strict Helmet security headers
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      hsts: { maxAge: 31536000, includeSubDomains: true },
      referrerPolicy: { policy: 'no-referrer' },
    })
  );

  // Strict exact-match CORS allowlist
  const allowedOriginSet = new Set(env.ALLOWED_ORIGINS);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          // Non-browser healthchecks / server-to-server requests
          callback(null, true);
          return;
        }
        const normalized = origin.replace(/\/+$/, '');
        if (allowedOriginSet.has(normalized)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      exposedHeaders: ['Content-Disposition', 'X-Request-Id'],
      credentials: false,
      maxAge: 600,
    })
  );

  // Body size limit to prevent unbounded payload exhaustion
  app.use(express.json({ limit: '1mb' }));

  const rateKeyGenerator = (req: express.Request): string => {
    const userId = req.authUser?.id;
    const ip = req.ip || 'unknown';
    return userId ? `u:${userId}:${ip}` : `ip:${ip}`;
  };

  // General API rate limiter (Redis-backed when configured)
  const apiLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: rateKeyGenerator,
    store: new HybridRateLimitStore('api'),
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please slow down and try again shortly.',
      },
    },
  });

  // Stricter rate limiter on auth endpoints
  const authLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: new HybridRateLimitStore('auth'),
    message: {
      error: {
        code: 'AUTH_RATE_LIMITED',
        message: 'Too many login or registration attempts. Please try again later.',
      },
    },
  });

  // Stricter rate limiter for search & analytics queries
  const searchLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: rateKeyGenerator,
    store: new HybridRateLimitStore('search'),
    message: {
      error: {
        code: 'SEARCH_RATE_LIMITED',
        message: 'Too many search requests. Please wait a moment and try again.',
      },
    },
  });

  // Stricter rate limiter for heavy exports / reports
  const exportLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 25,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: rateKeyGenerator,
    store: new HybridRateLimitStore('export'),
    message: {
      error: {
        code: 'EXPORT_RATE_LIMITED',
        message: 'Too many export requests. Please wait before downloading again.',
      },
    },
  });

  // Public health endpoints (minimal payload; never expose credentials or DB details)
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 't2-adventures-api' });
  });

  app.get('/health/live', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.get('/health/ready', async (_req, res) => {
    try {
      const supabase = getSupabaseAdmin();
      const timeoutPromise = new Promise<{ error: Error }>((resolve) => {
        const timer = setTimeout(() => resolve({ error: new Error('timeout') }), 3_000);
        timer.unref();
      });
      const dbPromise = supabase
        .from('app_settings')
        .select('id', { head: true })
        .eq('id', 1);

      const result = await Promise.race([dbPromise, timeoutPromise]);
      if (result.error) {
        res.status(503).json({ status: 'not_ready' });
        return;
      }
      res.status(200).json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'not_ready' });
    }
  });

  // Strict rate limit on credential submission, search/analytics, and exports
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/admin-login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/auth/refresh', authLimiter);
  app.use('/api/dashboard/analytics', searchLimiter);
  app.use('/api/enquiries', searchLimiter);
  app.use('/api/exports', exportLimiter);

  // Routes
  app.use('/api/auth', apiLimiter, authRouter);
  app.use('/api/admin', apiLimiter, adminRouter);
  app.use('/api/dashboard', apiLimiter, dashboardRouter);
  app.use('/api/packages', apiLimiter, packagesRouter);
  app.use('/api/customers', apiLimiter, customersRouter);
  app.use('/api/bookings', apiLimiter, bookingsRouter);
  app.use('/api/payments', apiLimiter, paymentsRouter);
  app.use('/api/gst', apiLimiter, gstRouter);
  app.use('/api/communications', apiLimiter, communicationsRouter);
  app.use('/api/receipts', apiLimiter, receiptsRouter);
  app.use('/api/exports', apiLimiter, exportsRouter);
  app.use('/api/audit', apiLimiter, auditRouter);
  app.use('/api/enquiries', apiLimiter, enquiriesRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
