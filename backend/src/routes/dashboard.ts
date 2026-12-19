import { Router } from 'express';
import { asyncHandler } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';
import { analyticsFilterSchema } from '../validators/schemas';
import { queryFilteredAnalytics, type AnalyticsFilters } from '../services/analyticsService';
import { getSupabaseAdmin } from '../lib/supabase';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);

dashboardRouter.get(
  '/summary',
  asyncHandler(async (_req, res) => {
    const supabase = getSupabaseAdmin();
    const [result, totalCustomersRes] = await Promise.all([
      queryFilteredAnalytics({ page: 1, pageSize: 8, sortBy: 'created_at', sortDir: 'desc' }),
      supabase.from('customers').select('id', { count: 'exact', head: true }),
    ]);

    res.json({
      summary: {
        ...result.summary,
        totalCustomers: totalCustomersRes.count ?? result.summary.totalCustomers,
      },
      recentBookings: result.items,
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
