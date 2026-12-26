'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { KpiStripSkeleton, TableSkeleton } from '@/components/Skeletons';
import { KpiCell, StatusBadge, EmptyState } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatDateRange, formatINR } from '@/lib/format';
import type { AnalyticsRow, AnalyticsSummary } from '@/lib/types';

export default function DashboardPage() {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [recentBookings, setRecentBookings] = useState<AnalyticsRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{
        summary: AnalyticsSummary;
        recentBookings: AnalyticsRow[];
      }>('/api/dashboard/summary');
      setSummary(data.summary);
      setRecentBookings(data.recentBookings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, []);

  const collectionPct =
    summary && summary.totalPackageValue > 0
      ? Math.min(100, Math.round((summary.totalAdvanceReceived / summary.totalPackageValue) * 100))
      : 0;

  return (
    <AppShell>
      <div className="space-y-5">
        {/* Clean Heading (actions live only in the top header bar) */}
        <div>
          <h1 className="t2-page-title">Overview</h1>
          <p className="text-sm text-neutral-500 mt-0.5">
            Live package, customer, booking, and payment figures.
          </p>
        </div>

        {loading && !summary ? (
          <div className="space-y-5">
            <KpiStripSkeleton cells={4} rows={2} />
            <TableSkeleton columns={7} rows={5} />
          </div>
        ) : error ? (
          <div className="t2-card p-4 border-error-500/40 bg-error-50 flex items-center justify-between gap-2.5 text-error-700 text-base">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <p>{error}</p>
            </div>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="t2-btn-secondary py-1 px-2.5 text-xs shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        ) : summary ? (
          <>
            {/* Unified Divided KPI Ledger Strip (all 8 metrics, zero floating card clutter) */}
            <section className="t2-card overflow-hidden" aria-label="Key business metrics">
              <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-neutral-200 [&>*]:border-r [&>*]:border-neutral-200 lg:[&>*:nth-child(4n)]:border-r-0">
                <KpiCell
                  label="Total packages"
                  value={summary.totalPackages}
                  subtext={`${summary.activePackages} active`}
                />
                <KpiCell
                  label="Active packages"
                  value={summary.activePackages}
                  subtext="Open for bookings"
                />
                <KpiCell
                  label="Total customers"
                  value={summary.totalCustomers}
                  subtext="Unique profiles"
                />
                <KpiCell
                  label="Total bookings"
                  value={summary.totalBookings}
                  subtext={`${summary.totalPassengers} passengers`}
                />
              </div>
              <div className="border-t border-neutral-200 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-neutral-200 [&>*]:border-r [&>*]:border-neutral-200 lg:[&>*:nth-child(4n)]:border-r-0">
                <KpiCell
                  label="Total passengers"
                  value={summary.totalPassengers}
                  subtext="Non-cancelled PAX"
                />
                <KpiCell
                  label="Total package value"
                  value={formatINR(summary.totalPackageValue)}
                  subtext="Agreed booking total"
                />
                <KpiCell
                  label="Total received"
                  value={formatINR(summary.totalAdvanceReceived)}
                  subtext={`${summary.totalPaymentTransactions} transactions`}
                  tone="success"
                />
                <KpiCell
                  label="Outstanding balance"
                  value={formatINR(summary.outstandingBalance)}
                  subtext="Pending collection"
                  tone={summary.outstandingBalance > 0 ? 'primary' : 'default'}
                />
              </div>
            </section>

            {/* Collection Progress & Trip Status (GST tracking merged into package price) */}
            <section className="t2-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="t2-section-title">Collection progress</h2>
                <span className="text-sm font-medium text-neutral-600 tabular-nums">
                  {collectionPct}% collected
                </span>
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-100">
                <div
                  className="h-full bg-success-600 transition-all"
                  style={{ width: `${collectionPct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-neutral-100">
                <div>
                  <p className="text-sm text-neutral-500">Upcoming trips</p>
                  <p className="mt-0.5 text-2xl font-bold tabular-nums text-neutral-900">
                    {summary.upcomingPrograms}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-neutral-500">In progress</p>
                  <p className="mt-0.5 text-2xl font-bold tabular-nums text-warning-700">
                    {summary.inProgressPrograms}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-neutral-500">Completed</p>
                  <p className="mt-0.5 text-2xl font-bold tabular-nums text-success-700">
                    {summary.completedPrograms}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-neutral-500">Refunds issued</p>
                  <p className="mt-0.5 text-2xl font-bold tabular-nums text-neutral-900">
                    {formatINR(summary.totalRefunds)}
                  </p>
                </div>
              </div>
            </section>

            {/* Recent Bookings Dense CRM Table */}
            <section className="t2-card overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
                <h2 className="t2-section-title">Recent bookings</h2>
                <Link
                  href="/analytics"
                  className="text-sm font-medium text-primary-600 hover:underline"
                >
                  Open full analytics
                </Link>
              </div>

              {recentBookings.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-base font-medium text-neutral-800">No bookings yet</p>
                  <p className="mt-1 text-sm text-neutral-500">
                    Create a travel package, then register your first customer booking.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2 justify-center">
                    <Link href="/packages/new" className="t2-btn-secondary text-sm">
                      Create package
                    </Link>
                    <Link href="/customers/new" className="t2-btn-primary text-sm">
                      New customer
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full border-collapse">
                    <thead>
                      <tr>
                        <th className="t2-table-th">Booking ID</th>
                        <th className="t2-table-th">Customer</th>
                        <th className="t2-table-th">Package</th>
                        <th className="t2-table-th">Travel dates</th>
                        <th className="t2-table-th text-right">Value</th>
                        <th className="t2-table-th text-right">Balance</th>
                        <th className="t2-table-th">Booking</th>
                        <th className="t2-table-th">Program</th>
                        <th className="t2-table-th text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentBookings.map((b) => (
                        <tr key={b.id} className="hover:bg-[#f8f9fb] transition-colors">
                          <td className="t2-table-td font-medium whitespace-nowrap">
                            <Link href={`/bookings/${b.id}`} className="text-primary-600 hover:underline">
                              {b.bookingCode}
                            </Link>
                          </td>
                          <td className="t2-table-td">
                            <div className="font-medium text-neutral-900">
                              {b.customerName || 'Unnamed draft'}
                            </div>
                            <div className="text-xs text-neutral-500">{b.primaryMobile || 'No mobile'}</div>
                          </td>
                          <td className="t2-table-td">
                            <div className="font-medium text-neutral-900">{b.packageName || '—'}</div>
                            <div className="text-xs text-neutral-500">
                              {b.destination || 'No destination'}
                              {b.categoryName ? `, ${b.categoryName}` : ''}
                            </div>
                          </td>
                          <td className="t2-table-td whitespace-nowrap text-sm text-neutral-600">
                            {formatDateRange(b.travelStart, b.travelEnd)}
                          </td>
                          <td className="t2-table-td text-right tabular-nums font-medium">
                            {formatINR(b.finalAgreedAmount)}
                          </td>
                          <td
                            className={`t2-table-td text-right tabular-nums font-medium ${
                              b.outstandingBalance > 0 ? 'text-primary-600' : 'text-neutral-500'
                            }`}
                          >
                            {formatINR(b.outstandingBalance)}
                          </td>
                          <td className="t2-table-td">
                            <StatusBadge status={b.bookingStatus} />
                          </td>
                          <td className="t2-table-td">
                            <StatusBadge status={b.programStatus} />
                          </td>
                          <td className="t2-table-td text-right">
                            <Link
                              href={`/bookings/${b.id}`}
                              className="text-sm font-medium text-neutral-700 hover:text-primary-600 whitespace-nowrap"
                            >
                              Open
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        ) : (
          <EmptyState title="No data available" description="Refresh to try loading dashboard metrics again." />
        )}
      </div>
    </AppShell>
  );
}
