import type { NextFunction, Request, Response } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError } from '../lib/errors';
import type { AuthUser, UserRole } from '../types/domain';

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]?.trim()) return null;
  return parts[1].trim();
}

/**
 * Verifies the Supabase JWT server-side via `auth.getUser(token)` (never bare decoding)
 * and loads the authoritative employee profile and role from PostgreSQL.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required. Please log in.'));
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData?.user) {
      next(new AppError(401, 'INVALID_SESSION', 'Your session has expired or is invalid. Please log in again.'));
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', userData.user.id)
      .single();

    if (profileError || !profile) {
      next(new AppError(403, 'PROFILE_NOT_FOUND', 'Employee profile not found. Contact the Owner.'));
      return;
    }

    if (!profile.is_active) {
      next(new AppError(403, 'ACCOUNT_DISABLED', 'Your employee account has been disabled.'));
      return;
    }

    const authUser: AuthUser = {
      id: profile.id as string,
      email: profile.email as string,
      fullName: profile.full_name as string,
      role: profile.role as UserRole,
      isActive: profile.is_active as boolean,
    };

    req.authUser = authUser;
    req.accessToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'));
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to perform this action.'
        )
      );
      return;
    }
    next();
  };
}
