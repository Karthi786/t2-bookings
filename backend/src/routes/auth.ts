import { Router } from 'express';
import { createSupabaseAuthClient, getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { normalizeEmail } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { loginSchema, refreshSchema, registerSchema } from '../validators/schemas';

export const authRouter = Router();

/**
 * Public check returning only whether new employee registration is enabled.
 */
authRouter.get(
  '/registration-status',
  asyncHandler(async (_req, res) => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('app_settings')
      .select('registration_enabled, company_name')
      .eq('id', 1)
      .single();

    if (error) {
      throw new AppError(500, 'SETTINGS_UNAVAILABLE', 'Unable to verify registration status.');
    }
    res.json({
      registrationEnabled: Boolean(data?.registration_enabled),
      companyName: data?.company_name ?? 'T2 Adventures',
    });
  })
);

/**
 * Simple employee registration (dummy email-style ID + password).
 * - Checks app_settings.registration_enabled server-side.
 * - Always assigns 'team' role (never trusts client input for role).
 * - Creates user immediately with email_confirm: true (no OTP / email verification).
 */
authRouter.post(
  '/register',
  validateBody(registerSchema),
  asyncHandler(async (req, res) => {
    const { fullName, password } = req.body as {
      fullName: string;
      email: string;
      password: string;
    };
    const email = normalizeEmail((req.body as { email: string }).email);

    const supabase = getSupabaseAdmin();

    // Fail-closed registration toggle check
    const { data: settings, error: settingsErr } = await supabase
      .from('app_settings')
      .select('registration_enabled')
      .eq('id', 1)
      .single();

    if (settingsErr || !settings) {
      throw new AppError(500, 'SETTINGS_UNAVAILABLE', 'Registration is temporarily unavailable.');
    }

    if (!settings.registration_enabled) {
      throw new AppError(
        403,
        'REGISTRATION_DISABLED',
        'New employee registration is currently disabled by the Owner.'
      );
    }

    // Prevent duplicate login IDs cleanly
    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('id')
      .ilike('email', email)
      .maybeSingle();

    if (existingProfile) {
      throw new AppError(409, 'DUPLICATE_EMAIL', 'An employee account with this login ID already exists.');
    }

    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
      },
    });

    if (createErr || !created?.user) {
      const msg = createErr?.message?.toLowerCase() ?? '';
      if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
        throw new AppError(409, 'DUPLICATE_EMAIL', 'An employee account with this login ID already exists.');
      }
      throw new AppError(400, 'REGISTRATION_FAILED', 'Unable to create account with the provided details.');
    }

    // Ensure profile row exists, ALWAYS has role 'team', and starts INACTIVE (pending admin approval)
    const { data: profile, error: profErr } = await supabase
      .from('profiles')
      .upsert(
        {
          id: created.user.id,
          email,
          full_name: fullName,
          role: 'team',
          is_active: false,
        },
        { onConflict: 'id' }
      )
      .select('id, email, full_name, role, is_active')
      .single();

    if (profErr || !profile) {
      // Roll back orphaned auth user on profile failure
      await supabase.auth.admin.deleteUser(created.user.id);
      throw new AppError(500, 'PROFILE_CREATE_FAILED', 'Account creation failed. Please try again.');
    }

    await writeAuditLog({
      actor: {
        id: profile.id as string,
        email: profile.email as string,
        fullName: profile.full_name as string,
        role: 'team',
        isActive: false,
      },
      action: 'EMPLOYEE_REGISTRATION_REQUESTED',
      entityType: 'profile',
      entityId: profile.id as string,
      newValues: { email, full_name: fullName, role: 'team', is_active: false },
    });

    res.status(201).json({
      message: 'Registration request submitted. Wait for admin approval before signing in.',
      pendingApproval: true,
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: 'team',
        isActive: false,
      },
      session: null,
    });
  })
);

/**
 * Email + password login. Always returns a uniform error message on failure.
 */
authRouter.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const email = normalizeEmail((req.body as { email: string }).email);
    const { password } = req.body as { password: string };

    const authClient = createSupabaseAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data?.session || !data?.user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid login ID or password.');
    }

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', data.user.id)
      .single();

    if (profileErr || !profile || !profile.is_active) {
      throw new AppError(
        403,
        'ACCOUNT_PENDING_OR_BLOCKED',
        'Your account is waiting for admin approval or has been blocked.'
      );
    }

    res.json({
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: profile.role,
        isActive: profile.is_active,
      },
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      },
    });
  })
);

/**
 * Refreshes an active Supabase session using a stored refresh token while
 * re-checking that the employee profile is still active in PostgreSQL.
 */
authRouter.post(
  '/refresh',
  validateBody(refreshSchema),
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body as { refreshToken: string };

    const authClient = createSupabaseAuthClient();
    const { data, error } = await authClient.auth.refreshSession({
      refresh_token: refreshToken,
    });

    if (error || !data?.session || !data?.user) {
      throw new AppError(401, 'INVALID_SESSION', 'Your session has expired. Please log in again.');
    }

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', data.user.id)
      .single();

    if (profileErr || !profile || !profile.is_active) {
      throw new AppError(
        403,
        'ACCOUNT_PENDING_OR_BLOCKED',
        'Your account is waiting for admin approval or has been blocked.'
      );
    }

    res.json({
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: profile.role,
        isActive: profile.is_active,
      },
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      },
    });
  })
);

/**
 * Separate Owner/Admin login endpoint (used exclusively by the unlisted admin portal).
 * Rejects non-owner accounts server-side even with valid credentials.
 */
authRouter.post(
  '/admin-login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const email = normalizeEmail((req.body as { email: string }).email);
    const { password } = req.body as { password: string };

    const authClient = createSupabaseAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data?.session || !data?.user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid admin credentials.');
    }

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', data.user.id)
      .single();

    if (profileErr || !profile || !profile.is_active || profile.role !== 'owner') {
      throw new AppError(403, 'ADMIN_ACCESS_REQUIRED', 'Admin access is restricted to the Owner account.');
    }

    await writeAuditLog({
      actor: {
        id: profile.id as string,
        email: profile.email as string,
        fullName: profile.full_name as string,
        role: 'owner',
        isActive: true,
      },
      action: 'ADMIN_LOGIN',
      entityType: 'profile',
      entityId: profile.id as string,
    });

    res.json({
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: profile.role,
        isActive: profile.is_active,
      },
      session: {
        accessToken: data.session.access_token,
        expiresAt: data.session.expires_at,
      },
    });
  })
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ user: req.authUser });
  })
);

authRouter.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    if (req.accessToken) {
      await supabase.auth.admin.signOut(req.accessToken, 'local');
    }
    res.json({ message: 'Logged out successfully.' });
  })
);

/**
 * Minimal active employee list for Assigned Employee dropdowns.
 */
authRouter.get(
  '/employees',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role')
      .eq('is_active', true)
      .order('full_name', { ascending: true });

    if (error) throw error;
    res.json({
      employees: (data ?? []).map((e) => ({
        id: e.id,
        fullName: e.full_name,
        role: e.role,
      })),
    });
  })
);
