'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { FileSpreadsheet, X, ArrowUpDown, Loader2, Search } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { AnalyticsCharts } from '@/components/AnalyticsCharts';
import { useDestinations } from '@/components/DestinationPicker';
import { KpiCell, StatusBadge, Spinner, EmptyState } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { apiRequest, downloadAuthorizedFile, ApiError } from '@/lib/api';
import { formatDate, formatDateRange, formatINR, toQueryString } from '@/lib/format';
import {
  type AnalyticsRow,
  type AnalyticsSummary,
  type TravelPackage,
} from '@/lib/types';

const INITIAL_FILTERS = {
  search: '',
  packageId: '',
  destination: '',
  travelFrom: '',
  travelTo: '',
  paymentStatus: '',
  bookingCode: '',
  mobile: '',
  hasOutstanding: '',
};

function AnalyticsPageInner() {
  const { showToast } = useToast();
  const { destinations } = useDestinations();
  const searchParams = useSearchParams();
  const urlSearch = searchParams.get('search') ?? '';

  const [filters, setFilters] = useState({ ...INITIAL_FILTERS, search: urlSearch });
  const [applied, setApplied] = useState({ ...INITIAL_FILTERS, search: urlSearch });
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [packages, setPackages] = useState<TravelPackage[]>([]);
  const [allRows, setAllRows] = useState<AnalyticsRow[]>([]);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const pageSize = 25;
  const rows = allRows.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => {
    apiRequest<{ packages: TravelPackage[] }>('/api/packages')
      .then((p) => setPackages(p.packages))
      .catch(() => {
        // non-fatal
      });
  }, []);

  const fetchAnalytics = async (f = applied, sBy = sortBy, sDir = sortDir) => {
    setLoading(true);
    try {
      const qs = toQueryString({ ...f, page: 1, pageSize: 200, sortBy: sBy, sortDir: sDir });
      const data = await apiRequest<{
        items: AnalyticsRow[];
        total: number;
        summary: AnalyticsSummary;
      }>(`/api/dashboard/analytics${qs}`);
      setAllRows(data.items);
      setTotal(data.total);
      setSummary(data.summary);
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setFilters((prev) => ({ ...prev, search: urlSearch }));
    setApplied((prev) => ({ ...prev, search: urlSearch }));
    setPage(1);
  }, [urlSearch]);

  useEffect(() => {
    void fetchAnalytics(applied, sortBy, sortDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, sortBy, sortDir]);

  const applyFilters = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setPage(1);
    setApplied({ ...filters });
  };

  const clearFilters = () => {
    setFilters(INITIAL_FILTERS);
    setPage(1);
    setApplied(INITIAL_FILTERS);
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const handleDownloadExcel = async () => {
    setExporting(true);
    try {
      const qs = toQueryString({ ...applied, reportType: 'bookings', sortBy, sortDir });
      await downloadAuthorizedFile(`/api/exports/xlsx${qs}`, 't2-bookings.xlsx');
      showToast('success', 'Excel downloaded.');
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 25));

  return (
    <AppShell>
      <div className="space-y-4">
        {/* Header with Single Clean Excel Download */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="t2-page-title">Analytics</h1>
            <p className="text-sm text-neutral-500 mt-0.5">
              {total} matching booking records
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleDownloadExcel()}
            className="t2-btn-primary text-sm self-start sm:self-auto"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" />
            )}
            Download Excel
          </button>
        </div>

        {/* Clean Divided KPI Strip */}
        {summary ? (
          <section className="t2-card overflow-hidden">
            <div className="grid grid-cols-2 lg:grid-cols-6 divide-y lg:divide-y-0 divide-neutral-200 [&>*]:border-r [&>*]:border-neutral-200 lg:[&>*:last-child]:border-r-0">
              <KpiCell label="Customers" value={summary.totalCustomers} />
              <KpiCell label="Bookings" value={summary.totalBookings} />
              <KpiCell label="Passengers" value={summary.totalPassengers} />
              <KpiCell label="Package value" value={formatINR(summary.totalPackageValue)} />
              <KpiCell
                label="Received"
                value={formatINR(summary.totalAdvanceReceived)}
                tone="success"
              />
              <KpiCell
                label="Balance"
                value={formatINR(summary.outstandingBalance)}
                tone={summary.outstandingBalance > 0 ? 'primary' : 'default'}
              />
            </div>
          </section>
        ) : null}

        {/* Compact Horizontal Scroll Filter Bar */}
        <form onSubmit={applyFilters} className="t2-card px-3 py-2.5 overflow-x-auto">
          <div className="flex items-end gap-2.5 min-w-max">
            <div className="w-[190px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">Search</label>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={filters.search}
                  onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                  placeholder="ID, name, mobile..."
                  className="t2-input py-1 pl-8 text-sm"
                />
              </div>
            </div>

            <div className="w-[165px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">Package</label>
              <select
                value={filters.packageId}
                onChange={(e) => setFilters({ ...filters, packageId: e.target.value })}
                className="t2-input py-1 text-sm"
              >
                <option value="">All packages</option>
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-[140px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">Destination</label>
              <select
                value={filters.destination}
                onChange={(e) => setFilters({ ...filters, destination: e.target.value })}
                className="t2-input py-1 text-sm"
              >
                <option value="">All</option>
                {destinations.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-[138px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">From date</label>
              <input
                type="date"
                value={filters.travelFrom}
                onChange={(e) => setFilters({ ...filters, travelFrom: e.target.value })}
                className="t2-input py-1 text-sm"
              />
            </div>

            <div className="w-[138px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">To date</label>
              <input
                type="date"
                value={filters.travelTo}
                onChange={(e) => setFilters({ ...filters, travelTo: e.target.value })}
                className="t2-input py-1 text-sm"
              />
            </div>

            <div className="w-[135px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">Payment status</label>
              <select
                value={filters.paymentStatus}
                onChange={(e) => setFilters({ ...filters, paymentStatus: e.target.value })}
                className="t2-input py-1 text-sm"
              >
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="partially_paid">Partially paid</option>
                <option value="fully_paid">Fully paid</option>
              </select>
            </div>

            <div className="w-[130px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">Booking ID</label>
              <input
                type="text"
                value={filters.bookingCode}
                onChange={(e) => setFilters({ ...filters, bookingCode: e.target.value })}
                placeholder="19122026001"
                className="t2-input py-1 text-sm"
              />
            </div>

            <div className="w-[130px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">Mobile number</label>
              <input
                type="text"
                value={filters.mobile}
                onChange={(e) => setFilters({ ...filters, mobile: e.target.value })}
                placeholder="Phone"
                className="t2-input py-1 text-sm"
              />
            </div>

            <div className="w-[120px]">
              <label className="text-[11px] font-medium text-neutral-500 block mb-0.5">Balance</label>
              <select
                value={filters.hasOutstanding}
                onChange={(e) => setFilters({ ...filters, hasOutstanding: e.target.value })}
                className="t2-input py-1 text-sm"
              >
                <option value="">Any</option>
                <option value="true">Has balance</option>
                <option value="false">Zero balance</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5 pb-[1px]">
              <button type="submit" className="t2-btn-primary py-1.5 px-3 text-xs">
                Apply
              </button>
              <button
                type="button"
                onClick={clearFilters}
                className="t2-btn-secondary py-1.5 px-2.5 text-xs"
                title="Clear filters"
              >
                <X className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>
        </form>

        {/* Clean Data Table (no GST column bloat) */}
        {loading ? (
          <div className="t2-card">
            <Spinner label="Loading bookings..." />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="No matching bookings"
            description="Adjust or clear the filters to see more records."
            action={
              <button type="button" onClick={clearFilters} className="t2-btn-secondary text-sm">
                Clear filters
              </button>
            }
          />
        ) : (
          <>
            <AnalyticsCharts
              rows={allRows}
              groupBy={applied.destination ? 'package' : 'destination'}
            />
            <section className="t2-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr>
                    <th className="t2-table-th">
                      <button
                        type="button"
                        onClick={() => toggleSort('booking_code')}
                        className="inline-flex items-center gap-1 hover:text-neutral-900"
                      >
                        Booking ID <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="t2-table-th">Customer</th>
                    <th className="t2-table-th">Contact</th>
                    <th className="t2-table-th">Destination</th>
                    <th className="t2-table-th">Package / category</th>
                    <th className="t2-table-th">
                      <button
                        type="button"
                        onClick={() => toggleSort('travel_start_snapshot')}
                        className="inline-flex items-center gap-1 hover:text-neutral-900"
                      >
                        Travel dates <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="t2-table-th text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('number_of_persons')}
                        className="inline-flex items-center gap-1 hover:text-neutral-900"
                      >
                        Pax <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="t2-table-th text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('final_agreed_amount')}
                        className="inline-flex items-center gap-1 hover:text-neutral-900"
                      >
                        Value <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="t2-table-th text-right">Received</th>
                    <th className="t2-table-th text-right">Balance</th>
                    <th className="t2-table-th">Payment</th>
                    <th className="t2-table-th">
                      <button
                        type="button"
                        onClick={() => toggleSort('created_at')}
                        className="inline-flex items-center gap-1 hover:text-neutral-900"
                      >
                        Created <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="t2-table-th text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-[#f8f9fb] transition-colors">
                      <td className="t2-table-td font-medium whitespace-nowrap tabular-nums">
                        <Link href={`/bookings/${r.id}`} className="text-primary-600 hover:underline">
                          {r.bookingCode}
                        </Link>
                      </td>
                      <td className="t2-table-td whitespace-nowrap">
                        <Link
                          href={`/customers/${r.customerId}`}
                          className="font-medium text-neutral-900 hover:text-primary-600"
                        >
                          {r.customerName || 'Unnamed draft'}
                        </Link>
                      </td>
                      <td className="t2-table-td text-sm text-neutral-600 whitespace-nowrap">
                        {r.primaryMobile || '—'}
                      </td>
                      <td className="t2-table-td whitespace-nowrap">{r.destination || '—'}</td>
                      <td className="t2-table-td">
                        <div className="font-medium whitespace-nowrap">{r.packageName || '—'}</div>
                        <div className="text-xs text-neutral-500">{r.categoryName || '—'}</div>
                      </td>
                      <td className="t2-table-td whitespace-nowrap text-sm text-neutral-600">
                        {formatDateRange(r.travelStart, r.travelEnd)}
                      </td>
                      <td className="t2-table-td text-right tabular-nums">{r.numberOfPersons}</td>
                      <td className="t2-table-td text-right tabular-nums font-medium">
                        {formatINR(r.finalAgreedAmount)}
                      </td>
                      <td className="t2-table-td text-right tabular-nums text-success-700">
                        {formatINR(r.netReceived)}
                      </td>
                      <td
                        className={`t2-table-td text-right tabular-nums font-medium ${
                          r.outstandingBalance > 0 ? 'text-primary-600' : 'text-neutral-500'
                        }`}
                      >
                        {formatINR(r.outstandingBalance)}
                      </td>
                      <td className="t2-table-td">
                        <StatusBadge status={r.paymentStatus} />
                      </td>
                      <td className="t2-table-td whitespace-nowrap text-sm text-neutral-500">
                        {formatDate(r.bookingDate)}
                      </td>
                      <td className="t2-table-td text-right whitespace-nowrap">
                        <Link
                          href={`/bookings/${r.id}`}
                          className="text-sm font-medium text-neutral-700 hover:text-primary-600"
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-neutral-200 bg-[#f8f9fb] px-4 py-2.5 text-sm">
              <span className="text-neutral-500">
                Showing {rows.length} of {total} records (page {page} of {totalPages})
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="t2-btn-secondary py-1 px-3 text-sm"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="t2-btn-secondary py-1 px-3 text-sm"
                >
                  Next
                </button>
              </div>
            </div>
          </section>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f3f4f6]" />}>
      <AnalyticsPageInner />
    </Suspense>
  );
}
