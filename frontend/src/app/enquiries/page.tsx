'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  Eye,
  Plus,
  Search,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useDestinations } from '@/components/DestinationPicker';
import { KpiStripSkeleton, TableSkeleton } from '@/components/Skeletons';
import { EmptyState, KpiCell, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { apiRequest, ApiError } from '@/lib/api';
import { formatDate, formatDateRange } from '@/lib/format';
import {
  ENQUIRY_STATUSES,
  ENQUIRY_STATUS_LABELS,
  type EnquiryRecord,
  type EnquiryStatus,
  type EnquirySummary,
  type TravelPackage,
} from '@/lib/types';

export default function EnquiriesPage() {
  const { showToast } = useToast();
  const { destinations } = useDestinations();

  const [enquiries, setEnquiries] = useState<EnquiryRecord[]>([]);
  const [summary, setSummary] = useState<EnquirySummary>({
    followUpCount: 0,
    interestedCount: 0,
    convertedCount: 0,
    lostCount: 0,
    totalCount: 0,
  });
  const [packages, setPackages] = useState<TravelPackage[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Exactly 4 filters + status filter
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | EnquiryStatus>('');
  const [destinationFilter, setDestinationFilter] = useState('');
  const [packageFilter, setPackageFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState('');

  useEffect(() => {
    apiRequest<{ packages: TravelPackage[] }>('/api/packages')
      .then((res) => setPackages(res.packages.filter((p) => p.status !== 'inactive')))
      .catch(() => {
        // Optional dropdown data
      });
  }, []);

  const filteredPackages = useMemo(() => {
    if (!destinationFilter) return packages;
    return packages.filter(
      (p) => p.destination.toLowerCase() === destinationFilter.toLowerCase()
    );
  }, [packages, destinationFilter]);

  const selectedPackage = useMemo(
    () => packages.find((p) => p.id === packageFilter) ?? null,
    [packages, packageFilter]
  );

  const availableBatches = useMemo(
    () => (selectedPackage?.departures ?? []).filter((d) => d.isActive),
    [selectedPackage]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadEnquiries = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('pageSize', String(pageSize));
      if (appliedSearch.trim()) qs.set('search', appliedSearch.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (destinationFilter) qs.set('destination', destinationFilter);
      if (packageFilter) qs.set('packageId', packageFilter);
      if (batchFilter) qs.set('departureId', batchFilter);

      const data = await apiRequest<{
        enquiries: EnquiryRecord[];
        total: number;
        summary: EnquirySummary;
      }>(`/api/enquiries?${qs.toString()}`, { signal: controller.signal });

      if (controller.signal.aborted) return;
      setEnquiries(data.enquiries);
      setTotal(data.total);
      setSummary(data.summary);
      setHasLoadedOnce(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      showToast('error', err instanceof ApiError ? err.message : 'Unable to load enquiries.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [
    page,
    appliedSearch,
    statusFilter,
    destinationFilter,
    packageFilter,
    batchFilter,
    showToast,
  ]);

  useEffect(() => {
    void loadEnquiries();
    return () => abortRef.current?.abort();
  }, [loadEnquiries]);

  const handleQuickStatus = async (enq: EnquiryRecord, nextStatus: EnquiryStatus) => {
    if (nextStatus === enq.status) return;
    setUpdatingId(enq.id);
    try {
      await apiRequest(`/api/enquiries/${enq.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      showToast('success', `${enq.enquiryCode} marked as ${ENQUIRY_STATUS_LABELS[nextStatus]}.`);
      await loadEnquiries();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to update status.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDestinationChange = (nextDest: string) => {
    setDestinationFilter(nextDest);
    if (packageFilter) {
      const pkg = packages.find((p) => p.id === packageFilter);
      if (nextDest && pkg && pkg.destination.toLowerCase() !== nextDest.toLowerCase()) {
        setPackageFilter('');
        setBatchFilter('');
      }
    }
    setPage(1);
  };

  const handlePackageChange = (nextPkgId: string) => {
    setPackageFilter(nextPkgId);
    setBatchFilter('');
    setPage(1);
  };

  const clearFilters = () => {
    setSearch('');
    setAppliedSearch('');
    setStatusFilter('');
    setDestinationFilter('');
    setPackageFilter('');
    setBatchFilter('');
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    appliedSearch || statusFilter || destinationFilter || packageFilter || batchFilter
  );

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const renderFollowUpCell = (e: EnquiryRecord) => {
    if (e.status === 'converted' || e.status === 'lost') {
      return <span className="text-xs text-neutral-400">Stopped</span>;
    }
    if (!e.nextFollowUpDate) {
      return <span className="text-xs text-neutral-400">Not scheduled</span>;
    }
    const label = formatDate(e.nextFollowUpDate);
    if (e.followUpBucket === 'overdue') {
      return (
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-error-50 px-2 py-0.5 text-xs font-medium text-error-700">
            <AlertTriangle className="h-3 w-3" />
            Overdue
          </span>
          <p className="text-xs text-error-700 tabular-nums">{label}</p>
        </div>
      );
    }
    if (e.followUpBucket === 'due_today') {
      return (
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-warning-50 px-2 py-0.5 text-xs font-medium text-warning-700">
            <CalendarClock className="h-3 w-3" />
            Due today
          </span>
          <p className="text-xs text-warning-700 tabular-nums">{label}</p>
        </div>
      );
    }
    return (
      <div className="space-y-0.5">
        <span className="text-xs font-medium text-neutral-700 tabular-nums">{label}</span>
        <p className="text-xs text-neutral-400">Upcoming</p>
      </div>
    );
  };

  return (
    <AppShell>
      <div className="space-y-5">
        {/* Heading */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="t2-page-title">Enquiries</h1>
            <p className="text-sm text-neutral-500 mt-0.5">
              Track customer enquiries, package batches, follow-ups, and booking conversions.
            </p>
          </div>
          <Link href="/enquiries/new" className="t2-btn-primary self-start sm:self-auto">
            <Plus className="h-4 w-4" />
            New enquiry
          </Link>
        </div>

        {/* 4 Summary Cards: Follow-ups | Interested | Converted | Lost */}
        {loading && !hasLoadedOnce ? (
          <KpiStripSkeleton cells={4} rows={1} />
        ) : (
        <section className="t2-card overflow-hidden" aria-label="Enquiry summary">
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-neutral-200 [&>*]:border-r [&>*]:border-neutral-200 lg:[&>*:nth-child(4n)]:border-r-0">
            <button
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === 'follow_up' ? '' : 'follow_up');
                setPage(1);
              }}
              className={`text-left transition-colors hover:bg-neutral-50 ${
                statusFilter === 'follow_up' ? 'bg-warning-50/60' : ''
              }`}
            >
              <KpiCell
                label="Follow-ups"
                value={summary.followUpCount}
                subtext="In follow-up"
                tone={summary.followUpCount > 0 ? 'warning' : 'default'}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === 'interested' ? '' : 'interested');
                setPage(1);
              }}
              className={`text-left transition-colors hover:bg-neutral-50 ${
                statusFilter === 'interested' ? 'bg-neutral-100/70' : ''
              }`}
            >
              <KpiCell
                label="Interested"
                value={summary.interestedCount}
                subtext="Interested leads"
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === 'converted' ? '' : 'converted');
                setPage(1);
              }}
              className={`text-left transition-colors hover:bg-neutral-50 ${
                statusFilter === 'converted' ? 'bg-success-50/60' : ''
              }`}
            >
              <KpiCell
                label="Converted"
                value={summary.convertedCount}
                subtext="Converted to booking"
                tone="success"
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === 'lost' ? '' : 'lost');
                setPage(1);
              }}
              className={`text-left transition-colors hover:bg-neutral-50 ${
                statusFilter === 'lost' ? 'bg-error-50/60' : ''
              }`}
            >
              <KpiCell
                label="Lost"
                value={summary.lostCount}
                subtext="Closed / lost"
                tone={summary.lostCount > 0 ? 'primary' : 'default'}
              />
            </button>
          </div>
        </section>
        )}

        {/* Simplified Pipeline & 4 Filters */}
        <section className="t2-card p-4 space-y-3">
          {/* Status Pills: All | New | Follow-up | Interested | Converted | Lost */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setStatusFilter('');
                setPage(1);
              }}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
                !statusFilter
                  ? 'border-neutral-900 bg-neutral-900 text-white'
                  : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              All
            </button>
            {ENQUIRY_STATUSES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(statusFilter === st ? '' : st);
                  setPage(1);
                }}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
                  statusFilter === st
                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                    : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50'
                }`}
              >
                {ENQUIRY_STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          {/* Compact 4-Filter Bar: Search | Destination | Package | Batch */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedSearch(search);
                setPage(1);
              }}
              className="lg:col-span-4"
            >
              <label className="t2-label">Search</label>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Enquiry ID, name, mobile..."
                  className="t2-input pl-8 py-1.5 text-sm"
                />
              </div>
            </form>

            <div className="lg:col-span-2">
              <label className="t2-label">Destination</label>
              <select
                value={destinationFilter}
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
                value={packageFilter}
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
                  disabled={!packageFilter || availableBatches.length === 0}
                  value={batchFilter}
                  onChange={(e) => {
                    setBatchFilter(e.target.value);
                    setPage(1);
                  }}
                  className="t2-input py-1.5 text-sm"
                >
                  <option value="">
                    {!packageFilter
                      ? 'Select package first'
                      : availableBatches.length === 0
                        ? 'No batches'
                        : 'All batches'}
                  </option>
                  {availableBatches.map((d) => (
                    <option key={d.id} value={d.id}>
                      {formatDateRange(d.startDate, d.endDate)}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  setAppliedSearch(search);
                  setPage(1);
                }}
                className="t2-btn-secondary py-1.5 px-3 text-sm shrink-0"
              >
                Search
              </button>

              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="t2-btn-ghost py-1.5 px-2.5 text-sm shrink-0"
                >
                  Clear
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {/* Enquiries Table */}
        {loading && enquiries.length === 0 ? (
          <TableSkeleton columns={7} rows={6} />
        ) : enquiries.length === 0 ? (
          <EmptyState
            title={hasActiveFilters ? 'No matching enquiries' : 'No enquiries yet'}
            description={
              hasActiveFilters
                ? 'Try clearing or adjusting your filters to view more leads.'
                : 'Add your first travel enquiry to start tracking follow-ups and conversions.'
            }
            action={
              hasActiveFilters ? (
                <button type="button" onClick={clearFilters} className="t2-btn-secondary">
                  Clear filters
                </button>
              ) : (
                <Link href="/enquiries/new" className="t2-btn-primary">
                  <Plus className="h-4 w-4" />
                  New enquiry
                </Link>
              )
            }
          />
        ) : (
          <section className="t2-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr>
                    <th className="t2-table-th">Enquiry ID</th>
                    <th className="t2-table-th">Customer</th>
                    <th className="t2-table-th">Contact</th>
                    <th className="t2-table-th">Destination / Package</th>
                    <th className="t2-table-th">Pax / Batch</th>
                    <th className="t2-table-th">Follow-up</th>
                    <th className="t2-table-th">Status</th>
                    <th className="t2-table-th text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {enquiries.map((e) => (
                    <tr
                      key={e.id}
                      className={`hover:bg-neutral-50/70 transition-colors ${
                        e.followUpBucket === 'overdue' ? 'bg-error-50/25' : ''
                      }`}
                    >
                      <td className="t2-table-td font-medium whitespace-nowrap tabular-nums">
                        <Link
                          href={`/enquiries/${e.id}`}
                          className="text-primary-600 hover:underline"
                        >
                          {e.enquiryCode}
                        </Link>
                        <p className="text-xs text-neutral-400 font-normal">
                          {formatDate(e.createdAt)}
                        </p>
                      </td>
                      <td className="t2-table-td font-medium text-neutral-900">
                        {e.fullName || <span className="text-neutral-400 font-normal">Unnamed</span>}
                      </td>
                      <td className="t2-table-td whitespace-nowrap tabular-nums text-neutral-700">
                        {e.mobileNumber || '—'}
                      </td>
                      <td className="t2-table-td">
                        <div className="font-medium text-neutral-900">
                          {e.interestedDestination || '—'}
                        </div>
                        {e.interestedPackageName ? (
                          <div className="text-xs text-neutral-500">{e.interestedPackageName}</div>
                        ) : null}
                      </td>
                      <td className="t2-table-td whitespace-nowrap tabular-nums">
                        <div>{e.numberOfPersons ? `${e.numberOfPersons} pax` : '—'}</div>
                        <div className="text-xs text-neutral-500">
                          {e.expectedTravelDate
                            ? formatDateRange(e.expectedTravelDate, e.expectedTravelEndDate)
                            : 'No batch'}
                        </div>
                      </td>
                      <td className="t2-table-td whitespace-nowrap">{renderFollowUpCell(e)}</td>
                      <td className="t2-table-td whitespace-nowrap">
                        <div className="flex flex-col gap-1 items-start">
                          <StatusBadge status={e.status} />
                          <select
                            aria-label={`Change status for ${e.enquiryCode}`}
                            disabled={updatingId === e.id}
                            value={e.status}
                            onChange={(ev) =>
                              void handleQuickStatus(e, ev.target.value as EnquiryStatus)
                            }
                            className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-xs text-neutral-700 focus:border-primary-500 focus:outline-none disabled:opacity-50"
                          >
                            {ENQUIRY_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {ENQUIRY_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td className="t2-table-td whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            href={`/enquiries/${e.id}`}
                            className="t2-btn-secondary py-1 px-2.5 text-xs"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </Link>
                          {e.status !== 'converted' ? (
                            <Link
                              href={`/customers/new?enquiryId=${e.id}`}
                              className="t2-btn-primary py-1 px-2.5 text-xs"
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5" />
                              Convert
                            </Link>
                          ) : e.convertedBookingId ? (
                            <Link
                              href={`/bookings/${e.convertedBookingId}`}
                              className="text-xs font-medium text-success-700 hover:underline"
                            >
                              View booking
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-2.5 text-sm text-neutral-600">
              <span className="tabular-nums">
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="t2-btn-secondary py-1 px-2.5 text-xs"
                >
                  Previous
                </button>
                <span className="tabular-nums text-xs">
                  Page {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="t2-btn-secondary py-1 px-2.5 text-xs"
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
