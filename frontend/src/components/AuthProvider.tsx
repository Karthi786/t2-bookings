'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ApiError,
  SESSION_MAX_AGE_MS,
  apiRequest,
  clearStoredSession,
  getStoredRefreshToken,
  getStoredToken,
  setStoredSession,
  setUnauthorizedHandler,
} from '@/lib/api';
import type { UserProfile } from '@/lib/types';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    fullName: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) => Promise<{ pendingApproval: boolean; message: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const handleExpired = useCallback(() => {
    setUser(null);
    router.replace('/login?expired=1');
  }, [router]);

  useEffect(() => {
    setUnauthorizedHandler(handleExpired);
    return () => setUnauthorizedHandler(null);
  }, [handleExpired]);

  const refreshUser = useCallback(async () => {
    const token = getStoredToken();
    const refreshToken = getStoredRefreshToken();
    if (!token && !refreshToken) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest<{ user: UserProfile }>('/api/auth/me');
      setUser(data.user);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        clearStoredSession();
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiRequest<{
      user: UserProfile;
      session: { accessToken: string; refreshToken?: string };
    }>('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: JSON.stringify({ email, password }),
    });
    setStoredSession(
      data.session.accessToken,
      JSON.stringify(data.user),
      data.session.refreshToken,
      Date.now() + SESSION_MAX_AGE_MS
    );
    setUser(data.user);
  }, []);

  const register = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      confirmPassword: string;
    }): Promise<{ pendingApproval: boolean; message: string }> => {
      const data = await apiRequest<{
        message?: string;
        pendingApproval?: boolean;
        user: UserProfile;
        session: { accessToken: string; refreshToken?: string } | null;
      }>('/api/auth/register', {
        method: 'POST',
        auth: false,
        body: JSON.stringify(payload),
      });
      if (data.session?.accessToken) {
        setStoredSession(
          data.session.accessToken,
          JSON.stringify(data.user),
          data.session.refreshToken,
          Date.now() + SESSION_MAX_AGE_MS
        );
        setUser(data.user);
      }
      return {
        pendingApproval: Boolean(data.pendingApproval || !data.session?.accessToken),
        message:
          data.message ??
          'Registration request submitted. Wait for admin approval before signing in.',
      };
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      if (getStoredToken()) {
        await apiRequest('/api/auth/logout', { method: 'POST' });
      }
    } catch {
      // Clear local session regardless of network failure
    } finally {
      clearStoredSession();
      setUser(null);
      router.replace('/login');
    }
  }, [router]);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
