import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { asyncHandler } from '../lib/errors';
import { requireAuth, requireRole } from '../middleware/auth';

export const auditRouter = Router();

auditRouter.use(requireAuth, requireRole('owner', 'manager'));

auditRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.slice(0, 60) : undefined;

    let query = supabase
      .from('audit_logs')
      .select(
        `
        id, actor_id, actor_role, action, entity_type, entity_id,
        old_values, new_values, metadata, created_at,
        actor:actor_id (full_name, email)
        `
      )
      .order('created_at', { ascending: false })
      .limit(limit);

    if (entityType) {
      query = query.eq('entity_type', entityType);
    }

    const { data, error } = await query;
    if (error) throw error;

    res.json({
      logs: (data ?? []).map((l) => {
        const actor = Array.isArray(l.actor) ? l.actor[0] : l.actor;
        return {
          id: l.id,
          actorId: l.actor_id,
          actorName: actor?.full_name ?? 'System',
          actorEmail: actor?.email ?? '',
          actorRole: l.actor_role,
          action: l.action,
          entityType: l.entity_type,
          entityId: l.entity_id,
          oldValues: l.old_values,
          newValues: l.new_values,
          metadata: l.metadata,
          createdAt: l.created_at,
        };
      }),
    });
  })
);
