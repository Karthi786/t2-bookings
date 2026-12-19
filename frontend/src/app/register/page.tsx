'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, AlertCircle, Lock, ShieldCheck, Check, Clock } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider';
import { BrandLogo } from '@/components/BrandLogo';
import { useToast } from '@/components/ToastProvider';
import { PasswordInput } from '@/components/ui';
import { apiRequest, ApiError } from '@/lib/api';

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Employee name is required').max(120),
    email: z.string().trim().email('Enter a valid email-style login ID').max(254),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128)
      .regex(/[A-Za-z]/, 'Include at least one letter')
      .regex(/[0-9]/, 'Include at least one number'),
    confirmPassword: z.string().min(1, 'Confirm your password'),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

type RegisterValues = z.infer<typeof registerSchema>;

export default function RegisterPage() {
  const { user, register: registerAccount } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const [regEnabled, setRegEnabled] = useState<boolean | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<{
    name: string;
    email: string;
  } | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
  });

  const passwordValue = watch('password') ?? '';
  const hasLength = passwordValue.length >= 8;
  const hasLetter = /[A-Za-z]/.test(passwordValue);
  const hasNumber = /[0-9]/.test(passwordValue);

  useEffect(() => {
    if (user) {
      router.replace('/dashboard');
      return;
    }
    apiRequest<{ registrationEnabled: boolean }>('/api/auth/registration-status', { auth: false })
      .then((res) => setRegEnabled(res.registrationEnabled))
      .catch(() => setRegEnabled(true));
  }, [user, router]);

  const onSubmit = async (values: RegisterValues) => {
    setServerError(null);
    try {
      const result = await registerAccount(values);
      if (result.pendingApproval) {
        setSubmittedRequest({ name: values.fullName, email: values.email });
        showToast('success', 'Registration request sent for approval.');
      } else {
        showToast('success', 'Account created.');
        router.replace('/dashboard');
      }
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : 'Unable to create account. Try again.'
      );
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white">
      {/* Left Brand Panel */}
      <div className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-[#1d2430] text-white p-10">
        <BrandLogo size="lg" showWordmark dark />

        <div className="max-w-sm space-y-4">
          <h1 className="text-4xl font-bold leading-tight tracking-tight text-white">
            Set up your employee account.
          </h1>
          <p className="text-base leading-relaxed text-[#a9b3c4]">
            Any email-style login ID works immediately without inbox verification. New accounts start with Team member permissions.
          </p>
        </div>

        <div className="border-t border-white/10 pt-5 flex items-center gap-2 text-sm text-[#8e98a8]">
          <ShieldCheck className="h-4 w-4 text-primary-400 shrink-0" />
          <span>Role elevation is managed by the Owner</span>
        </div>
      </div>

      {/* Right Form Panel */}
      <div className="lg:col-span-7 flex flex-col justify-center items-center px-6 py-12 bg-[#f3f4f6] lg:bg-white">
        <div className="w-full max-w-[400px]">
          <div className="lg:hidden mb-8">
            <BrandLogo size="md" showWordmark />
          </div>

          {submittedRequest ? (
            <div className="space-y-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-md bg-warning-50 text-warning-700">
                <Clock className="h-5 w-5" />
              </div>
              <h2 className="text-3xl font-bold text-neutral-900">Request submitted</h2>
              <p className="text-base text-neutral-600">
                Your employee account for <strong>{submittedRequest.name}</strong> ({submittedRequest.email}) has been sent for approval. Once accepted by the admin, you can sign in with your login ID and password.
              </p>
              <Link href="/login" className="t2-btn-primary inline-flex">
                Go to sign in
              </Link>
            </div>
          ) : regEnabled === false ? (
            <div className="space-y-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-warning-50 text-warning-700">
                <Lock className="h-5 w-5" />
              </div>
              <h2 className="text-3xl font-bold text-neutral-900">Registration paused</h2>
              <p className="text-base text-neutral-600">
                New employee registration is currently disabled by the Owner. Contact the Owner to request access.
              </p>
              <Link href="/login" className="t2-btn-primary inline-flex">
                Back to sign in
              </Link>
            </div>
          ) : (
            <>
              <h2 className="text-3xl font-bold text-neutral-900 tracking-tight">Create account</h2>
              <p className="mt-1.5 text-base text-neutral-500">
                New employees receive the Team role by default.
              </p>

              {serverError ? (
                <div className="mt-5 flex items-start gap-2 rounded-md border border-error-500/40 bg-error-50 px-3 py-2.5 text-sm text-error-700">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{serverError}</span>
                </div>
              ) : null}

              <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="fullName" className="t2-label">
                    Employee name
                  </label>
                  <input
                    id="fullName"
                    type="text"
                    placeholder="Karthik"
                    className="t2-input py-2"
                    {...register('fullName')}
                  />
                  {errors.fullName ? (
                    <p className="mt-1 text-xs text-error-600">{errors.fullName.message}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="email" className="t2-label">
                    Login ID (email format)
                  </label>
                  <input
                    id="email"
                    type="email"
                    autoComplete="username"
                    placeholder="karthik@example.com"
                    className="t2-input py-2"
                    {...register('email')}
                  />
                  {errors.email ? (
                    <p className="mt-1 text-xs text-error-600">{errors.email.message}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="password" className="t2-label">
                    Password
                  </label>
                  <PasswordInput
                    id="password"
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    className="py-2"
                    {...register('password')}
                  />
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    {[
                      [hasLength, '8+ characters'],
                      [hasLetter, 'One letter'],
                      [hasNumber, 'One number'],
                    ].map(([ok, text]) => (
                      <span
                        key={String(text)}
                        className={`inline-flex items-center gap-1 ${
                          ok ? 'text-success-700 font-medium' : 'text-neutral-400'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                        {text}
                      </span>
                    ))}
                  </div>
                  {errors.password ? (
                    <p className="mt-1 text-xs text-error-600">{errors.password.message}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="confirmPassword" className="t2-label">
                    Confirm password
                  </label>
                  <PasswordInput
                    id="confirmPassword"
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    className="py-2"
                    {...register('confirmPassword')}
                  />
                  {errors.confirmPassword ? (
                    <p className="mt-1 text-xs text-error-600">{errors.confirmPassword.message}</p>
                  ) : null}
                </div>

                <button type="submit" disabled={isSubmitting} className="t2-btn-primary w-full py-2.5">
                  {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {isSubmitting ? 'Creating account...' : 'Create account'}
                </button>
              </form>

              <p className="mt-6 border-t border-neutral-200 pt-5 text-sm text-neutral-600">
                Already have an account?{' '}
                <Link href="/login" className="font-medium text-primary-600 hover:underline">
                  Sign in
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
