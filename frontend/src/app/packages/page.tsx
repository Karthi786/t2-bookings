'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Search, LayoutGrid, List } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useDestinations } from '@/components/DestinationPicker';
import { CardGridSkeleton, TableSkeleton } from '@/components/Skeletons';
import { EmptyState, StatusBadge } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatDateRange, formatINR, toQueryString } from '@/lib/format';
import { type TravelPackage } from '@/lib/types';

export default function PackagesPage() {
  const { destinations } = useDestinations();
  const [packages, setPackages] = useState<TravelPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [destination, setDestination] = useState('');
  const [view, setView] = useState<'table' | 'grid'>('table');

  const load = async () => {
    setLoading(true);
    try {
      const qs = toQueryString({ search, status, destination });
      const data = await apiRequest<{ packages: TravelPackage[] }>(`/api/packages${qs}`);
      setPackages(data.packages);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, destination]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void load();
  };

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="t2-page-title">Packages</h1>
            <p className="mt-0.5 text-sm text-neutral-500">
              {packages.length} travel packages with categories, pricing, and departure slots.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <div className="inline-flex rounded-md border border-neutral-300 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setView('table')}
                aria-label="Table view"
                className={`p-1.5 ${
                  view === 'table' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-500 hover:text-neutral-900'
                }`}
              >
                <List className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setView('grid')}
                aria-label="Grid view"
                className={`p-1.5 border-l border-neutral-200 ${
                  view === 'grid' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-500 hover:text-neutral-900'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </div>
            <Link href="/packages/new" className="t2-btn-primary text-sm">
              <Plus className="h-3.5 w-3.5" />
              Create package
            </Link>
          </div>
        </div>

        {/* Filter bar */}
        <form onSubmit={handleSearch} className="t2-card p-3 grid grid-cols-1 gap-2.5 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search package name or destination"
              className="t2-input pl-9"
            />
          </div>
          <select value={destination} onChange={(e) => setDestination(e.target.value)} className="t2-input">
            <option value="">All destinations</option>
            {destinations.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="t2-input">
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
              <option value="inactive">Inactive</option>
            </select>
            <button type="submit" className="t2-btn-secondary text-sm shrink-0">
              Search
            </button>
          </div>
        </form>

        {loading && packages.length === 0 ? (
          view === 'grid' ? (
            <CardGridSkeleton count={6} />
          ) : (
            <TableSkeleton columns={7} rows={6} />
          )
        ) : packages.length === 0 ? (
          <EmptyState
            title="No packages found"
            description="Create a travel package with pricing categories and departure dates."
            action={
              <Link href="/packages/new" className="t2-btn-primary text-sm">
                <Plus className="h-3.5 w-3.5" />
                Create package
              </Link>
            }
          />
        ) : view === 'table' ? (
          <section className="t2-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr>
                    <th className="t2-table-th">Package name</th>
                    <th className="t2-table-th">Destination</th>
                    <th className="t2-table-th">Duration</th>
                    <th className="t2-table-th text-right">Starting price</th>
                    <th className="t2-table-th text-right">Categories</th>
                    <th className="t2-table-th text-right">Departures</th>
                    <th className="t2-table-th">Next departure</th>
                    <th className="t2-table-th text-right">Bookings</th>
                    <th className="t2-table-th">Status</th>
                    <th className="t2-table-th text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {packages.map((pkg) => {
                    const minPrice =
                      pkg.categories.length > 0
                        ? Math.min(...pkg.categories.map((c) => c.price))
                        : null;
                    const nextDep =
                      pkg.departures.find((d) => d.status === 'available') ?? pkg.departures[0];
                    return (
                      <tr key={pkg.id} className="hover:bg-[#f8f9fb] transition-colors">
                        <td className="t2-table-td font-medium">
                          <Link href={`/packages/${pkg.id}`} className="text-primary-600 hover:underline">
                            {pkg.name}
                          </Link>
                        </td>
                        <td className="t2-table-td text-neutral-700">{pkg.destination || '—'}</td>
                        <td className="t2-table-td text-sm text-neutral-600 whitespace-nowrap">
                          {pkg.durationDays !== null || pkg.durationNights !== null
                            ? `${pkg.durationDays ?? 0}D / ${pkg.durationNights ?? 0}N`
                            : '—'}
                        </td>
                        <td className="t2-table-td text-right tabular-nums font-medium">
                          {minPrice !== null ? formatINR(minPrice) : '—'}
                        </td>
                        <td className="t2-table-td text-right tabular-nums">{pkg.categories.length}</td>
                        <td className="t2-table-td text-right tabular-nums">{pkg.departures.length}</td>
                        <td className="t2-table-td text-sm text-neutral-600 whitespace-nowrap">
                          {nextDep ? formatDateRange(nextDep.startDate, nextDep.endDate) : '—'}
                        </td>
                        <td className="t2-table-td text-right tabular-nums font-medium">
                          {pkg.bookingCount ?? 0}
                        </td>
                        <td className="t2-table-td">
                          <StatusBadge status={pkg.status} />
                        </td>
                        <td className="t2-table-td text-right">
                          <Link
                            href={`/packages/${pkg.id}`}
                            className="text-sm font-medium text-neutral-700 hover:text-primary-600"
                          >
                            Manage
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {packages.map((pkg) => {
              const minPrice =
                pkg.categories.length > 0
                  ? Math.min(...pkg.categories.map((c) => c.price))
                  : null;
              const nextDep =
                pkg.departures.find((d) => d.status === 'available') ?? pkg.departures[0];
              return (
                <Link
                  key={pkg.id}
                  href={`/packages/${pkg.id}`}
                  className="t2-card flex flex-col justify-between p-4 hover:border-neutral-400 transition-colors"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-neutral-500">
                          {pkg.destination || 'No destination'}
                        </p>
                        <h2 className="mt-0.5 text-xl font-bold text-neutral-900 truncate">
                          {pkg.name}
                        </h2>
                      </div>
                      <StatusBadge status={pkg.status} />
                    </div>
                    {pkg.durationDays !== null || pkg.durationNights !== null ? (
                      <p className="mt-1 text-sm text-neutral-500">
                        {pkg.durationDays ?? 0} days, {pkg.durationNights ?? 0} nights
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-4 pt-3 border-t border-neutral-100 flex items-end justify-between text-sm">
                    <div>
                      <p className="text-xs text-neutral-500">
                        {pkg.categories.length} categories, {pkg.departures.length} dates
                      </p>
                      <p className="mt-0.5 font-bold text-neutral-900 tabular-nums">
                        {minPrice !== null ? `From ${formatINR(minPrice)}` : 'No pricing'}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-neutral-500">{pkg.bookingCount ?? 0} bookings</p>
                      <p className="mt-0.5 text-xs text-neutral-600">
                        {nextDep ? formatDateRange(nextDep.startDate, nextDep.endDate) : 'No dates'}
                      </p>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
