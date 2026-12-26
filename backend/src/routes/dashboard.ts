import { Router } from 'express';
import { getEnv } from '../config/env';
import { CACHE_KEYS, getOrSetCache } from '../lib/cache';
import { asyncHandler } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';
import { analyticsFilterSchema } from '../validators/schemas';
import {
  getDashboardSummaryStats,
  getRecentBookings,
  queryFilteredAnalytics,
  type AnalyticsFilters,
} from '../services/analyticsService';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);

dashboardRouter.get(
  '/summary',
  asyncHandler(async (_req, res) => {
    const env = getEnv();
    // Cache ONLY non-PII aggregate counts; recentBookings rows are always read fresh from PostgreSQL
    const [summaryResult, recentBookings] = await Promise.all([
      getOrSetCache(
        CACHE_KEYS.dashboardSummary,
        env.CACHE_TTL_DASHBOARD,
        getDashboardSummaryStats
      ),
      getRecentBookings(8),
    ]);
    res.json({
      summary: summaryResult.data,
      recentBookings,
    });
  })
);

dashboardRouter.get(
  '/analytics',
  validateQuery(analyticsFilterSchema),
  asyncHandler(async (req, res) => {
    const filters = req.query as unknown as AnalyticsFilters;
    const result = await queryFilteredAnalytics(filters, { paginate: true });
    res.json(result);
  })
);
