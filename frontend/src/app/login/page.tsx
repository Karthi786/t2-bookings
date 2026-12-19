'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, AlertCircle, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider';
import { BrandLogo } from '@/components/BrandLogo';
import { useToast } from '@/components/ToastProvider';
import { PasswordInput } from '@/components/ui';
import { ApiError } from '@/lib/api';

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid login ID'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

function LoginFormInner() {
  const { user, login } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const expired = searchParams.get('expired') === '1';
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  useEffect(() => {
    if (user) router.replace('/dashboard');
  }, [user, router]);

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      await login(values.email, values.password);
      showToast('success', 'Signed in to T2 Adventures.');
      router.replace('/dashboard');
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : 'Unable to sign in. Check your login ID and password.'
      );
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white">
      {/* Left Brand / Operations Panel */}
      <div className="hidden lg:flex lg:col-span-5 xl:col-span-5 flex-col justify-between bg-[#1d2430] text-white p-10">
        <BrandLogo size="lg" showWordmark dark />

        <div className="max-w-sm space-y-4">
          <h1 className="text-4xl font-bold leading-tight tracking-tight text-white">
            Ride Beyond Limits
          </h1>
          <p className="text-base leading-relaxed text-[#a9b3c4]">
            Premium Himalayan motorcycle expeditions — expert captains, full support, unforgettable passes.
          </p>
        </div>

        <div className="border-t border-white/10 pt-5 flex items-center gap-2 text-sm text-[#8e98a8]">
          <ShieldCheck className="h-4 w-4 text-primary-400 shrink-0" />
          <span>Authorized internal employees only</span>
        </div>
      </div>

      {/* Right Focused Credential Panel */}
      <div className="lg:col-span-7 xl:col-span-7 flex flex-col justify-center items-center px-6 py-12 bg-[#f3f4f6] lg:bg-white">
        <div className="w-full max-w-[380px]">
          <div className="lg:hidden mb-8">
            <BrandLogo size="md" showWordmark />
          </div>

          <h2 className="text-3xl font-bold text-neutral-900 tracking-tight">Sign in</h2>
          <p className="mt-1.5 text-base text-neutral-500">
            Use your employee login ID and password.
          </p>

          {expired ? (
            <div className="mt-5 flex items-start gap-2 rounded-md border border-warning-500/40 bg-warning-50 px-3 py-2.5 text-sm text-warning-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>Your session ended. Sign in again to continue.</span>
            </div>
          ) : null}

          {serverError ? (
            <div className="mt-5 flex items-start gap-2 rounded-md border border-error-500/40 bg-error-50 px-3 py-2.5 text-sm text-error-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{serverError}</span>
            </div>
          ) : null}

          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="t2-label">
                Login ID
              </label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                placeholder="name@example.com"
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
                autoComplete="current-password"
                placeholder="Enter password"
                className="py-2"
                {...register('password')}
              />
              {errors.password ? (
                <p className="mt-1 text-xs text-error-600">{errors.password.message}</p>
              ) : null}
            </div>

            <button type="submit" disabled={isSubmitting} className="t2-btn-primary w-full py-2.5">
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {isSubmitting ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 border-t border-neutral-200 pt-5 text-sm text-neutral-600">
            New team member?{' '}
            <Link href="/register" className="font-medium text-primary-600 hover:underline">
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-white" />}>
      <LoginFormInner />
    </Suspense>
  );
}
