'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, RefreshCw, Search, UserPlus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { TableSkeleton } from '@/components/Skeletons';
import { EmptyState } from '@/components/ui';
import { apiRequest, ApiError } from '@/lib/api';
import { formatDate, formatINR, toQueryString } from '@/lib/format';
import { CUSTOMER_SOURCE_LABELS, type CustomerListItem } from '@/lib/types';

export default function CustomersPage() {
  const [customers, setCustomers] = useState<CustomerListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async (p = page, q = debouncedSearch) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const qs = toQueryString({ search: q, page: p, pageSize: 25 });
      const data = await apiRequest<{ customers: CustomerListItem[]; total: number }>(
        `/api/customers${qs}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setCustomers(data.customers);
      setTotal(data.total);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof ApiError ? err.message : 'Unable to load customers.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [page, debouncedSearch]);

  useEffect(() => {
    void load(page, debouncedSearch);
    return () => abortRef.current?.abort();
  }, [load, page, debouncedSearch]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setDebouncedSearch(search.trim());
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / 25));

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="t2-page-title">Customers</h1>
            <p className="mt-0.5 text-sm text-neutral-500">
              {total} registered customer profiles.
            </p>
          </div>
          <Link href="/customers/new" className="t2-btn-primary text-sm self-start sm:self-auto">
            <UserPlus className="h-3.5 w-3.5" />
            New customer
          </Link>
        </div>

        <form onSubmit={handleSearch} className="t2-card p-3 flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer ID, name, mobile, WhatsApp, or email"
              className="t2-input pl-9"
            />
          </div>
          <button type="submit" className="t2-btn-secondary text-sm">
            Search
          </button>
        </form>

        {error ? (
          <div className="t2-card p-4 border-error-500/40 bg-error-50 flex items-center justify-between gap-2.5 text-error-700 text-sm">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void load(page, debouncedSearch)}
              className="t2-btn-secondary py-1 px-2.5 text-xs shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        ) : null}

        {loading && customers.length === 0 ? (
          <TableSkeleton columns={9} rows={7} />
        ) : customers.length === 0 ? (
          <EmptyState
            title="No customers found"
            description="Register a customer and save their booking record."
            action={
              <Link href="/customers/new" className="t2-btn-primary text-sm">
                <UserPlus className="h-3.5 w-3.5" />
                New customer
              </Link>
            }
          />
        ) : (
          <section className="t2-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr>
                    <th className="t2-table-th">Customer ID</th>
                    <th className="t2-table-th">Name</th>
                    <th className="t2-table-th">Contact</th>
                    <th className="t2-table-th">Source</th>
                    <th className="t2-table-th text-right">Bookings</th>
                    <th className="t2-table-th text-right">Total value</th>
                    <th className="t2-table-th text-right">Received</th>
                    <th className="t2-table-th text-right">Outstanding</th>
                    <th className="t2-table-th">Added</th>
                    <th className="t2-table-th text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => (
                    <tr key={c.id} className="hover:bg-[#f8f9fb] transition-colors">
                      <td className="t2-table-td font-medium whitespace-nowrap">
                        <Link href={`/customers/${c.id}`} className="text-primary-600 hover:underline">
                          {c.customerCode}
                        </Link>
                      </td>
                      <td className="t2-table-td font-medium text-neutral-900">
                        {c.fullName || 'Unnamed draft'}
                      </td>
                      <td className="t2-table-td text-sm text-neutral-600">
                        <div>{c.primaryMobile || '—'}</div>
                        {c.whatsappNumber && c.whatsappNumber !== c.primaryMobile ? (
                          <div className="text-xs text-neutral-400">WhatsApp: {c.whatsappNumber}</div>
                        ) : null}
                      </td>
                      <td className="t2-table-td text-sm text-neutral-600">
                        {c.customerSource ? CUSTOMER_SOURCE_LABELS[c.customerSource] : '—'}
                      </td>
                      <td className="t2-table-td text-right tabular-nums font-medium">
                        {c.bookingsCount}
                      </td>
                      <td className="t2-table-td text-right tabular-nums">{formatINR(c.totalValue)}</td>
                      <td className="t2-table-td text-right tabular-nums text-success-700">
                        {formatINR(c.totalReceived)}
                      </td>
                      <td
                        className={`t2-table-td text-right tabular-nums font-medium ${
                          c.totalOutstanding > 0 ? 'text-primary-600' : 'text-neutral-500'
                        }`}
                      >
                        {formatINR(c.totalOutstanding)}
                      </td>
                      <td className="t2-table-td whitespace-nowrap text-sm text-neutral-500">
                        {formatDate(c.createdAt)}
                      </td>
                      <td className="t2-table-td text-right whitespace-nowrap">
                        <Link
                          href={`/customers/${c.id}`}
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

            {total > 25 ? (
              <div className="flex items-center justify-between border-t border-neutral-200 bg-[#f8f9fb] px-4 py-2.5 text-sm">
                <span className="text-neutral-500">
                  Page {page} of {totalPages}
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
            ) : null}
          </section>
        )}
      </div>
    </AppShell>
  );
}
