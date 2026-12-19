import { getSupabaseAdmin } from './supabase';
import { sanitizeLogValue } from './sanitize';
import type { AuthUser } from '../types/domain';

interface AuditEntry {
  actor: AuthUser | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Redacts keys that could ever hold credentials or tokens before audit persistence.
 */
const REDACTED_KEYS = new Set([
  'password',
  'confirmPassword',
  'accessToken',
  'refreshToken',
  'authorization',
  'token',
  'serviceRoleKey',
]);

function redactObject(obj: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!obj) return null;
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (REDACTED_KEYS.has(k)) {
      result[k] = '[REDACTED]';
    } else if (v !== undefined) {
      result[k] = v;
    }
  }
  return result;
}

export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('audit_logs').insert({
      actor_id: entry.actor?.id ?? null,
      actor_role: entry.actor?.role ?? null,
      action: entry.action.slice(0, 120),
      entity_type: entry.entityType.slice(0, 80),
      entity_id: entry.entityId ?? null,
      old_values: redactObject(entry.oldValues),
      new_values: redactObject(entry.newValues),
      metadata: redactObject(entry.metadata),
    });
    if (error) {
      console.error(
        JSON.stringify({
          level: 'warn',
          event: 'audit_log_write_failed',
          action: sanitizeLogValue(entry.action),
          entityType: sanitizeLogValue(entry.entityType),
          errorCode: sanitizeLogValue(error.code),
        })
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        level: 'warn',
        event: 'audit_log_exception',
        action: sanitizeLogValue(entry.action),
        message: sanitizeLogValue(err instanceof Error ? err.message : 'unknown'),
      })
    );
  }
}
