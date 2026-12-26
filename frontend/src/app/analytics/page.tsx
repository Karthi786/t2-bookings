'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowUpDown,
  BarChart2,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useDestinations } from '@/components/DestinationPicker';
import { ChartSkeleton, KpiStripSkeleton, TableSkeleton } from '@/components/Skeletons';
import { EmptyState, KpiCell, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { apiRequest, downloadAuthorizedFile, ApiError } from '@/lib/api';
import { formatDate, formatDateRange, formatINR, toQueryString } from '@/lib/format';
import {
  type AnalyticsRow,
  type AnalyticsSummary,
  type PackageDeparture,
  type TravelPackage,
} from '@/lib/types';

const AnalyticsCharts = dynamic(
  () => import('@/components/AnalyticsCharts').then((m) => m.AnalyticsCharts),
  { ssr: false, loading: () => <ChartSkeleton /> }
);

function AnalyticsPageInner() {
  const { showToast } = useToast();
  const { destinations } = useDestinations();
  const searchParams = useSearchParams();
  const urlSearch = searchParams.get('search') ?? '';

  // Exact 4 filters: Search, Destination, Package, Batch
  const [searchInput, setSearchInput] = useState(urlSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(urlSearch);
  const [destination, setDestination] = useState('');
  const [packageId, setPackageId] = useState('');
  const [departureId, setDepartureId] = useState('');

  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(25);

  const [packages, setPackages] = useState<TravelPackage[]>([]);
  const [batches, setBatches] = useState<PackageDeparture[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);

  const [rows, setRows] = useState<AnalyticsRow[]>([]);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [showCharts, setShowCharts] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  // Load package list on demand for filter dropdown
  useEffect(() => {
    apiRequest<{ packages: TravelPackage[] }>('/api/packages')
      .then((p) => setPackages(p.packages.filter((pkg) => pkg.status !== 'inactive')))
      .catch(() => {
        // Non-fatal
      });
  }, []);

  // Sync URL ?search= parameter
  useEffect(() => {
    setSearchInput(urlSearch);
    setDebouncedSearch(urlSearch);
    setPage(1);
  }, [urlSearch]);

  // 350ms debounced search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Filter packages by selected destination (all active packages when destination is empty)
  const filteredPackages = useMemo(() => {
    if (!destination) return packages;
    return packages.filter(
      (p) => p.destination.toLowerCase() === destination.toLowerCase()
    );
  }, [packages, destination]);

  // Fetch batches only when a package is selected
  useEffect(() => {
    if (!packageId) {
      setBatches([]);
      setLoadingBatches(false);
      return;
    }

    const pkgFromList = packages.find((p) => p.id === packageId);
    if (pkgFromList?.departures?.length) {
      setBatches(pkgFromList.departures.filter((d) => d.isActive));
      return;
    }

    let active = true;
    setLoadingBatches(true);
    apiRequest<{ package: TravelPackage }>(`/api/packages/${packageId}`)
      .then((res) => {
        if (active) {
          setBatches((res.package.departures ?? []).filter((d) => d.isActive));
        }
      })
      .catch(() => {
        if (active) setBatches([]);
      })
      .finally(() => {
        if (active) setLoadingBatches(false);
      });

    return () => {
      active = false;
    };
  }, [packageId, packages]);

  const fetchAnalytics = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const qs = toQueryString({
        search: debouncedSearch,
        destination,
        packageId,
        departureId,
        page,
        pageSize,
        sortBy,
        sortDir,
      });
      const data = await apiRequest<{
        items: AnalyticsRow[];
        total: number;
        summary: AnalyticsSummary;
      }>(`/api/dashboard/analytics${qs}`, { signal: controller.signal });

      if (controller.signal.aborted) return;
      setRows(data.items);
      setTotal(data.total);
      setSummary(data.summary);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof ApiError ? err.message : 'Unable to load analytics.';
      setError(msg);
      showToast('error', msg);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, destination, packageId, departureId, page, pageSize, sortBy, sortDir, showToast]);

  useEffect(() => {
    void fetchAnalytics();
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchAnalytics]);

  const handleDestinationChange = (nextDest: string) => {
    setDestination(nextDest);
    if (packageId) {
      const pkg = packages.find((p) => p.id === packageId);
      if (nextDest && pkg && pkg.destination.toLowerCase() !== nextDest.toLowerCase()) {
        setPackageId('');
        setDepartureId('');
      }
    }
    setPage(1);
  };

  const handlePackageChange = (nextPkgId: string) => {
    setPackageId(nextPkgId);
    setDepartureId('');
    setPage(1);
  };

  const clearFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setDestination('');
    setPackageId('');
    setDepartureId('');
    setPage(1);
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const handleDownloadExcel = async () => {
    setExporting(true);
    try {
      const qs = toQueryString({
        search: debouncedSearch,
        destination,
        packageId,
        departureId,
        reportType: 'bookings',
        sortBy,
        sortDir,
      });
      await downloadAuthorizedFile(`/api/exports/xlsx${qs}`, 't2-bookings.xlsx');
      showToast('success', 'Excel downloaded.');
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const hasActiveFilters = Boolean(debouncedSearch || destination || packageId || departureId);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <AppShell>
      <div className="space-y-4">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="t2-page-title">Analytics</h1>
            <p className="text-sm text-neutral-500 mt-0.5 tabular-nums">
              {total} matching booking record{total === 1 ? '' : 's'}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setShowCharts((v) => !v)}
              className="t2-btn-secondary text-sm"
            >
              <BarChart2 className="h-3.5 w-3.5" />
              {showCharts ? 'Hide charts' : 'Show charts'}
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleDownloadExcel()}
              className="t2-btn-primary text-sm"
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-3.5 w-3.5" />
              )}
              Download Excel
            </button>
          </div>
        </div>

        {/* Summary KPI Strip (skeleton only on initial load) */}
        {!summary && loading ? (
          <KpiStripSkeleton cells={6} rows={1} />
        ) : summary ? (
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

        {/* Exact 4 Filters: 1. Search | 2. Destination | 3. Package | 4. Batch */}
        <section className="t2-card px-3.5 py-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
            <div className="lg:col-span-4">
              <label className="t2-label">Search</label>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Booking ID, customer name, mobile..."
                  className="t2-input py-1.5 pl-8 text-sm"
                />
              </div>
            </div>

            <div className="lg:col-span-2">
              <label className="t2-label">Destination</label>
              <select
                value={destination}
                onChange={(e) => handleDestinationChange(e.target.value)}
                className="t2-input py-1.5 text-sm"
              >
                <option value="">All destinations</option>
                {destinations.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-3">
              <label className="t2-label">Package</label>
              <select
                value={packageId}
                onChange={(e) => handlePackageChange(e.target.value)}
                className="t2-input py-1.5 text-sm"
              >
                <option value="">All packages</option>
                {filteredPackages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-3 flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <label className="t2-label">Batch</label>
                <select
                  disabled={!packageId || loadingBatches || batches.length === 0}
                  value={departureId}
                  onChange={(e) => {
                    setDepartureId(e.target.value);
                    setPage(1);
                  }}
                  className="t2-input py-1.5 text-sm"
                >
                  <option value="">
                    {!packageId
                      ? 'Select package first'
                      : loadingBatches
                        ? 'Loading batches...'
                        : batches.length === 0
                          ? 'No batches'
                          : 'All batches'}
                  </option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {formatDateRange(b.startDate, b.endDate)}
                    </option>
                  ))}
                </select>
              </div>

              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="t2-btn-secondary py-1.5 px-2.5 text-xs shrink-0"
                  title="Clear filters"
                >
                  <X className="h-3.5 w-3.5" />
                  Clear
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {/* Inline Error + Retry */}
        {error ? (
          <div className="t2-card p-4 border-error-500/40 bg-error-50 flex items-center justify-between gap-3 text-error-700 text-sm">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void fetchAnalytics()}
              className="t2-btn-secondary py-1 px-2.5 text-xs shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        ) : null}

        {/* Lazy-loaded Charts (loaded only when requested) */}
        {showCharts && rows.length > 0 ? (
          <AnalyticsCharts
            rows={rows}
            groupBy={destination ? 'package' : 'destination'}
          />
        ) : null}

        {/* Table with quiet skeleton on initial load */}
        {loading && rows.length === 0 ? (
          <TableSkeleton columns={11} rows={8} />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No matching bookings"
            description="Adjust or clear the filters to see more records."
            action={
              hasActiveFilters ? (
                <button type="button" onClick={clearFilters} className="t2-btn-secondary text-sm">
                  Clear filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <section className={`t2-card overflow-hidden transition-opacity ${loading ? 'opacity-70' : ''}`}>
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

            {/* Server-side Pagination with 25 / 50 / 100 selector */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-neutral-200 bg-[#f8f9fb] px-4 py-2.5 text-sm">
              <div className="flex items-center gap-3 text-neutral-500 tabular-nums">
                <span>
                  Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
                </span>
                <select
                  aria-label="Rows per page"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value) as 25 | 50 | 100);
                    setPage(1);
                  }}
                  className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-xs text-neutral-700"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="t2-btn-secondary py-1 px-3 text-sm"
                >
                  Previous
                </button>
                <span className="text-xs text-neutral-500 tabular-nums">
                  Page {page} / {totalPages}
                </span>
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
