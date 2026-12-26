import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { writeAuditLog } from '../lib/audit';
import { invalidatePackageCaches } from '../lib/cache';
import { sanitizeLogValue } from '../lib/sanitize';
import { requireAuth, requireRole } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import {
  clearDataSchema,
  updateEmployeeSchema,
  updateSettingsSchema,
} from '../validators/schemas';

export const adminRouter = Router();

adminRouter.use(requireAuth);

adminRouter.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('app_settings')
      .select('company_name, registration_enabled, default_gst_rate, updated_at')
      .eq('id', 1)
      .single();

    if (error || !data) throw new AppError(500, 'SETTINGS_ERROR', 'Unable to load settings.');
    res.json({
      companyName: data.company_name,
      registrationEnabled: data.registration_enabled,
      defaultGstRate: Number(data.default_gst_rate),
      updatedAt: data.updated_at,
    });
  })
);

adminRouter.patch(
  '/settings',
  requireRole('owner'),
  validateBody(updateSettingsSchema),
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    const body = req.body as {
      registrationEnabled?: boolean;
      companyName?: string;
      defaultGstRate?: number;
    };

    const { data: oldRow } = await supabase
      .from('app_settings')
      .select('company_name, registration_enabled, default_gst_rate')
      .eq('id', 1)
      .single();

    const updates: Record<string, unknown> = { updated_by: req.authUser!.id };
    if (body.registrationEnabled !== undefined) updates.registration_enabled = body.registrationEnabled;
    if (body.companyName !== undefined) updates.company_name = body.companyName;
    if (body.defaultGstRate !== undefined) updates.default_gst_rate = body.defaultGstRate;

    const { data, error } = await supabase
      .from('app_settings')
      .update(updates)
      .eq('id', 1)
      .select('company_name, registration_enabled, default_gst_rate, updated_at')
      .single();

    if (error || !data) throw error ?? new AppError(500, 'SETTINGS_UPDATE_FAILED', 'Unable to update settings.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'SETTINGS_UPDATED',
      entityType: 'app_settings',
      oldValues: oldRow ?? null,
      newValues: updates,
    });

    res.json({
      companyName: data.company_name,
      registrationEnabled: data.registration_enabled,
      defaultGstRate: Number(data.default_gst_rate),
      updatedAt: data.updated_at,
    });
  })
);

adminRouter.get(
  '/employees',
  requireRole('owner', 'manager'),
  asyncHandler(async (_req, res) => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, is_active, created_at, updated_at')
      .order('created_at', { ascending: true });

    if (error) throw error;
    res.json({
      employees: (data ?? []).map((p) => ({
        id: p.id,
        email: p.email,
        fullName: p.full_name,
        role: p.role,
        isActive: p.is_active,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
      })),
    });
  })
);

adminRouter.patch(
  '/employees/:id',
  requireRole('owner'),
  validateBody(updateEmployeeSchema),
  asyncHandler(async (req, res) => {
    const employeeId = parseUuidParam(req.params.id, 'employee ID');
    const body = req.body as {
      role?: 'owner' | 'manager' | 'team';
      isActive?: boolean;
      fullName?: string;
    };

    const supabase = getSupabaseAdmin();
    const { data: target, error: findErr } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', employeeId)
      .single();

    if (findErr || !target) {
      throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
    }

    // Prevent the sole Owner from locking themselves out or removing Owner access
    if (
      target.role === 'owner' &&
      ((body.role && body.role !== 'owner') || body.isActive === false)
    ) {
      const { count } = await supabase
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .eq('role', 'owner')
        .eq('is_active', true);

      if ((count ?? 0) <= 1) {
        throw new AppError(
          400,
          'LAST_OWNER_PROTECTED',
          'Cannot demote or disable the last active Owner account.'
        );
      }
    }

    const updates: Record<string, unknown> = {};
    if (body.role !== undefined) updates.role = body.role;
    if (body.isActive !== undefined) updates.is_active = body.isActive;
    if (body.fullName !== undefined) updates.full_name = body.fullName;

    if (Object.keys(updates).length === 0) {
      res.json({
        employee: {
          id: target.id,
          email: target.email,
          fullName: target.full_name,
          role: target.role,
          isActive: target.is_active,
        },
      });
      return;
    }

    const { data: updated, error: updateErr } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', employeeId)
      .select('id, email, full_name, role, is_active, updated_at')
      .single();

    if (updateErr || !updated) throw updateErr ?? new AppError(500, 'UPDATE_FAILED', 'Unable to update employee.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'EMPLOYEE_UPDATED',
      entityType: 'profile',
      entityId: employeeId,
      oldValues: {
        role: target.role,
        is_active: target.is_active,
        full_name: target.full_name,
      },
      newValues: updates,
    });

    res.json({
      employee: {
        id: updated.id,
        email: updated.email,
        fullName: updated.full_name,
        role: updated.role,
        isActive: updated.is_active,
        updatedAt: updated.updated_at,
      },
    });
  })
);

adminRouter.delete(
  '/employees/:id',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const employeeId = parseUuidParam(req.params.id, 'employee ID');
    if (employeeId === req.authUser!.id) {
      throw new AppError(400, 'SELF_DELETE_BLOCKED', 'You cannot remove your own Owner account.');
    }

    const supabase = getSupabaseAdmin();
    const { data: target, error: findErr } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', employeeId)
      .single();

    if (findErr || !target) {
      throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
    }

    if (target.role === 'owner') {
      throw new AppError(400, 'OWNER_DELETE_BLOCKED', 'Owner accounts cannot be removed here.');
    }

    const { error: authDelErr } = await supabase.auth.admin.deleteUser(employeeId);
    if (authDelErr) {
      throw new AppError(500, 'DELETE_FAILED', 'Unable to remove employee auth account.');
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: 'EMPLOYEE_REMOVED',
      entityType: 'profile',
      entityId: employeeId,
      oldValues: { email: target.email, full_name: target.full_name, role: target.role },
    });

    res.json({ message: 'Employee removed successfully.' });
  })
);

/**
 * Deletes ONLY user-entered operational data (packages, departures, categories,
 * customers, bookings, payments, GST rows, receipts, WhatsApp logs) in FK order.
 * Preserves profiles, auth.users, app_settings, and append-only audit_logs.
 */
const CLEARABLE_TABLES = [
  'receipts',
  'communication_logs',
  'gst_transactions',
  'gst_records',
  'payments',
  'bookings',
  'customers',
  'package_departures',
  'package_categories',
  'packages',
] as const;

adminRouter.post(
  '/clear-data',
  requireRole('owner'),
  validateBody(clearDataSchema),
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    const deletedCounts: Record<string, number> = {};

    for (const table of CLEARABLE_TABLES) {
      const { error, count } = await supabase
        .from(table)
        .delete({ count: 'exact' })
        .not('id', 'is', null);

      if (error) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'admin_clear_data_failed',
            table,
            errorCode: sanitizeLogValue(error.code),
          })
        );
        throw new AppError(
          500,
          'CLEAR_DATA_FAILED',
          'Unable to clear operational records. Check server logs.'
        );
      }
      deletedCounts[table] = count ?? 0;
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: 'ADMIN_DATA_CLEARED',
      entityType: 'system',
      metadata: {
        deletedCounts,
        preserved: ['profiles', 'auth.users', 'app_settings', 'audit_logs'],
      },
    });

    await invalidatePackageCaches();

    res.json({
      message: 'All entered operational data has been cleared.',
      deletedCounts,
    });
  })
);
