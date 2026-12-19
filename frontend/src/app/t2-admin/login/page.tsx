'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, AlertCircle, Shield } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { PasswordInput } from '@/components/ui';
import { API_URL } from '@/lib/env';

const ADMIN_TOKEN_KEY = 't2_admin_access_token';

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/api/auth/admin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const body = (await res.json()) as {
        session?: { accessToken: string };
        error?: { message?: string };
      };

      if (!res.ok || !body.session?.accessToken) {
        setError(body.error?.message ?? 'Invalid admin credentials.');
        return;
      }

      window.sessionStorage.setItem(ADMIN_TOKEN_KEY, body.session.accessToken);
      router.replace('/t2-admin');
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#161b24] px-4 py-10">
      <div className="w-full max-w-[390px] rounded-lg border border-white/10 bg-white p-7 shadow-xl">
        <div className="flex items-center justify-between gap-3 mb-6">
          <BrandLogo size="md" showWordmark />
          <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-700">
            <Shield className="h-3 w-3 text-primary-600" />
            Admin
          </span>
        </div>

        <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Admin sign in</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Owner access only. Accounts are provisioned in Supabase.
        </p>

        {error ? (
          <div className="mt-4 flex items-start gap-2 rounded-md border border-error-500/40 bg-error-50 px-3 py-2 text-sm text-error-700">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="admin-email" className="t2-label">
              Admin email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@example.com"
              className="t2-input py-2"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="t2-label">
              Password
            </label>
            <PasswordInput
              id="admin-password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="py-2"
            />
          </div>

          <button type="submit" disabled={submitting} className="t2-btn-primary w-full py-2.5">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {submitting ? 'Verifying...' : 'Sign in to Admin'}
          </button>
        </form>
      </div>
    </div>
  );
}
