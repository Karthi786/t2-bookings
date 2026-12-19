'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Ban, Trash2, LogOut, Shield, RefreshCw, AlertTriangle } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { KpiCell, Modal, Spinner } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { API_URL } from '@/lib/env';
import { formatDate } from '@/lib/format';
import type { UserRole } from '@/lib/types';

const ADMIN_TOKEN_KEY = 't2_admin_access_token';

interface EmployeeRow {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

async function adminFetch<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    cache: 'no-store',
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('UNAUTHORIZED');
  }
  const body = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) {
    throw new Error(body.error?.message ?? `Request failed (${res.status})`);
  }
  return body;
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [regEnabled, setRegEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'pending' | 'active' | 'all'>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<EmployeeRow | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [clearing, setClearing] = useState(false);

  const loadData = useCallback(
    async (tok: string) => {
      setLoading(true);
      try {
        const [meRes, empRes, settingsRes] = await Promise.all([
          adminFetch<{ user: AdminUser }>('/api/auth/me', tok),
          adminFetch<{ employees: EmployeeRow[] }>('/api/admin/employees', tok),
          adminFetch<{ registrationEnabled: boolean }>('/api/admin/settings', tok),
        ]);
        if (meRes.user.role !== 'owner') {
          window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
          router.replace('/t2-admin/login');
          return;
        }
        setAdminUser(meRes.user);
        setEmployees(empRes.employees);
        setRegEnabled(settingsRes.registrationEnabled);
      } catch (err) {
        if (err instanceof Error && err.message === 'UNAUTHORIZED') {
          window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
          router.replace('/t2-admin/login');
          return;
        }
        showToast('error', err instanceof Error ? err.message : 'Unable to load admin data.');
      } finally {
        setLoading(false);
      }
    },
    [router, showToast]
  );

  useEffect(() => {
    const saved = window.sessionStorage.getItem(ADMIN_TOKEN_KEY);
    if (!saved) {
      router.replace('/t2-admin/login');
      return;
    }
    setToken(saved);
    void loadData(saved);
  }, [router, loadData]);

  const handleLogout = async () => {
    try {
      if (token) {
        await fetch(`${API_URL}/api/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      // ignore
    } finally {
      window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      router.replace('/t2-admin/login');
    }
  };

  const setEmployeeActive = async (emp: EmployeeRow, isActive: boolean) => {
    if (!token) return;
    setBusyId(emp.id);
    try {
      await adminFetch(`/api/admin/employees/${emp.id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      showToast('success', isActive ? `${emp.fullName} approved.` : `${emp.fullName} blocked.`);
      await loadData(token);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmRemove = async () => {
    if (!token || !removeTarget) return;
    setBusyId(removeTarget.id);
    try {
      await adminFetch(`/api/admin/employees/${removeTarget.id}`, token, {
        method: 'DELETE',
      });
      showToast('success', `${removeTarget.fullName} removed.`);
      setRemoveTarget(null);
      await loadData(token);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to remove user.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleRegistration = async () => {
    if (!token) return;
    try {
      const updated = await adminFetch<{ registrationEnabled: boolean }>(
        '/api/admin/settings',
        token,
        {
          method: 'PATCH',
          body: JSON.stringify({ registrationEnabled: !regEnabled }),
        }
      );
      setRegEnabled(updated.registrationEnabled);
      showToast(
        'success',
        updated.registrationEnabled ? 'Worker registration enabled.' : 'Worker registration paused.'
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to update setting.');
    }
  };

  const handleClearAllData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || confirmText.trim().toLowerCase() !== 'confirm') return;
    setClearing(true);
    try {
      await adminFetch<{
        message: string;
        deletedCounts: Record<string, number>;
      }>('/api/admin/clear-data', token, {
        method: 'POST',
        body: JSON.stringify({ confirmationText: confirmText.trim() }),
      });
      showToast('success', 'All entered operational data has been cleared.');
      setClearOpen(false);
      setConfirmText('');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to clear data.');
    } finally {
      setClearing(false);
    }
  };

  const nonOwners = employees.filter((e) => e.role !== 'owner');
  const pendingList = nonOwners.filter((e) => !e.isActive);
  const activeList = nonOwners.filter((e) => e.isActive);
  const visibleList =
    tab === 'pending' ? pendingList : tab === 'active' ? activeList : employees;

  return (
    <div className="min-h-screen bg-[#f3f4f6]">
      {/* Dedicated Admin Header */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#1d2430] text-white">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" showWordmark dark />
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium text-white">
              <Shield className="h-3 w-3 text-primary-400" />
              Admin panel
            </span>
          </div>

          <div className="flex items-center gap-3">
            {adminUser ? (
              <span className="hidden sm:inline text-sm text-[#b7c0ce]">{adminUser.fullName}</span>
            ) : null}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/20 px-3 py-1.5 text-sm font-medium text-white hover:bg-white/10 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-4 sm:px-6 py-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="t2-page-title">Access approvals</h1>
            <p className="text-sm text-neutral-500 mt-0.5">
              Accept pending worker requests, block active access, or remove accounts permanently.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleRegistration()}
              className={regEnabled ? 't2-btn-secondary text-sm' : 't2-btn-primary text-sm'}
            >
              {regEnabled ? 'Registration: Open' : 'Registration: Paused'}
            </button>
            <button
              type="button"
              onClick={() => token && void loadData(token)}
              className="t2-btn-ghost text-sm"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <section className="t2-card overflow-hidden">
          <div className="grid grid-cols-3 divide-x divide-neutral-200">
            <KpiCell label="Total employees" value={nonOwners.length} />
            <KpiCell
              label="Pending / blocked"
              value={pendingList.length}
              tone={pendingList.length > 0 ? 'warning' : 'default'}
            />
            <KpiCell label="Approved / active" value={activeList.length} tone="success" />
          </div>
        </section>

        {/* Tabs + Table */}
        <section className="t2-card overflow-hidden">
          <div className="flex border-b border-neutral-200 bg-[#f8f9fb] px-2">
            {(
              [
                ['pending', `Pending / blocked (${pendingList.length})`],
                ['active', `Approved (${activeList.length})`],
                ['all', `All accounts (${employees.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  tab === key
                    ? 'border-primary-500 text-primary-600 bg-white'
                    : 'border-transparent text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {loading ? (
            <Spinner label="Loading accounts..." />
          ) : visibleList.length === 0 ? (
            <p className="p-8 text-center text-sm text-neutral-500">
              {tab === 'pending'
                ? 'No pending requests or blocked accounts right now.'
                : 'No accounts in this view.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr>
                    <th className="t2-table-th">Name</th>
                    <th className="t2-table-th">Login ID</th>
                    <th className="t2-table-th">Role</th>
                    <th className="t2-table-th">Status</th>
                    <th className="t2-table-th">Requested</th>
                    <th className="t2-table-th text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleList.map((emp) => {
                    const isOwner = emp.role === 'owner';
                    const isBusy = busyId === emp.id;
                    return (
                      <tr key={emp.id} className="hover:bg-[#f8f9fb]">
                        <td className="t2-table-td font-medium text-neutral-900">{emp.fullName}</td>
                        <td className="t2-table-td text-sm text-neutral-600">{emp.email}</td>
                        <td className="t2-table-td capitalize text-sm text-neutral-600">{emp.role}</td>
                        <td className="t2-table-td">
                          {emp.isActive ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-50 px-2 py-0.5 text-xs font-medium text-success-700">
                              <span className="h-1.5 w-1.5 rounded-full bg-success-600" />
                              Approved
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-50 px-2 py-0.5 text-xs font-medium text-warning-700">
                              <span className="h-1.5 w-1.5 rounded-full bg-warning-600" />
                              Pending / blocked
                            </span>
                          )}
                        </td>
                        <td className="t2-table-td text-sm text-neutral-500 whitespace-nowrap">
                          {formatDate(emp.createdAt)}
                        </td>
                        <td className="t2-table-td text-right whitespace-nowrap space-x-2">
                          {isOwner ? (
                            <span className="text-xs text-neutral-400">Owner</span>
                          ) : (
                            <>
                              {!emp.isActive ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void setEmployeeActive(emp, true)}
                                  className="t2-btn-primary text-xs py-1 px-2.5"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Accept
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void setEmployeeActive(emp, false)}
                                  className="t2-btn-secondary text-xs py-1 px-2.5 text-warning-700"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  Block
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setRemoveTarget(emp)}
                                className="t2-btn-ghost text-xs py-1 px-2 text-error-600 hover:bg-error-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Remove
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Danger Zone: Clear User-Entered Operational Data */}
        <section className="t2-card border-error-500/30 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-error-50 text-error-600 shrink-0 mt-0.5">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-neutral-900">Clear entered data</h2>
              <p className="text-sm text-neutral-500 mt-0.5">
                Removes all user-entered packages, departures, customers, bookings, payments, and receipts. Keeps all employee/admin accounts, app settings, and audit logs intact.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmText('');
              setClearOpen(true);
            }}
            className="t2-btn-danger text-sm shrink-0 self-start sm:self-center"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear all data
          </button>
        </section>
      </main>

      <Modal
        open={clearOpen}
        onClose={() => {
          if (!clearing) {
            setClearOpen(false);
            setConfirmText('');
          }
        }}
        title="Confirm clearing entered data"
        size="md"
      >
        <form onSubmit={handleClearAllData} className="space-y-4">
          <div className="rounded-md border border-error-500/30 bg-error-50 p-3 text-sm text-error-700 space-y-1">
            <p className="font-bold">This permanently deletes user-entered data:</p>
            <p className="text-xs">
              Packages, categories, departure dates, customers, bookings, payments, receipts, and WhatsApp logs.
            </p>
          </div>
          <p className="text-xs text-neutral-600">
            <strong>Preserved:</strong> Admin &amp; employee accounts, login credentials, settings, and audit logs.
          </p>
          <div>
            <label htmlFor="confirm-clear" className="t2-label">
              Type <strong>confirm</strong> below to proceed
            </label>
            <input
              id="confirm-clear"
              type="text"
              autoFocus
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="confirm"
              className="t2-input"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={clearing}
              onClick={() => {
                setClearOpen(false);
                setConfirmText('');
              }}
              className="t2-btn-secondary text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={clearing || confirmText.trim().toLowerCase() !== 'confirm'}
              className="t2-btn-danger text-sm"
            >
              {clearing ? 'Clearing...' : 'Confirm & clear data'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title="Remove employee account"
        size="md"
      >
        <div className="space-y-4">
          <p className="text-sm text-neutral-700">
            Permanently remove <strong>{removeTarget?.fullName}</strong> ({removeTarget?.email})? They will no longer be able to sign in.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRemoveTarget(null)}
              className="t2-btn-secondary text-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void confirmRemove()}
              className="t2-btn-danger text-sm"
            >
              Remove permanently
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
