import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getEnv } from './config/env';
import { errorHandler, notFoundHandler } from './lib/errors';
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

export function createApp() {
  const env = getEnv();
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  // Assign request correlation ID
  app.use((req, res, next) => {
    const reqId = crypto.randomUUID();
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    res.setHeader('Cache-Control', 'no-store');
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

  // General API rate limiter
  const apiLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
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
    message: {
      error: {
        code: 'AUTH_RATE_LIMITED',
        message: 'Too many login or registration attempts. Please try again later.',
      },
    },
  });

  // Public health check
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 't2-adventures-api' });
  });

  // Strict rate limit only on credential submission endpoints
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/admin-login', authLimiter);
  app.use('/api/auth/register', authLimiter);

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

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
