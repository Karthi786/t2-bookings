'use client';

import React from 'react';

/**
 * Quiet, layout-matching skeleton primitives.
 * Uses neutral T2 Adventures shades and respects `prefers-reduced-motion`.
 */
export function SkeletonBar({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded bg-neutral-200/75 animate-pulse motion-reduce:animate-none ${className}`}
    />
  );
}

export function KpiStripSkeleton({
  cells = 4,
  rows = 1,
}: {
  cells?: 4 | 6;
  rows?: 1 | 2;
}) {
  const colsClass = cells === 6 ? 'grid-cols-2 lg:grid-cols-6' : 'grid-cols-2 lg:grid-cols-4';
  const colItems = Array.from({ length: cells });
  const rowItems = Array.from({ length: rows });

  return (
    <section className="t2-card overflow-hidden" aria-busy="true" aria-label="Loading summary">
      {rowItems.map((_, rIdx) => (
        <div
          key={rIdx}
          className={`${rIdx > 0 ? 'border-t border-neutral-200 ' : ''}grid ${colsClass} divide-y lg:divide-y-0 divide-neutral-200 [&>*]:border-r [&>*]:border-neutral-200 lg:[&>*:last-child]:border-r-0`}
        >
          {colItems.map((__, cIdx) => (
            <div key={cIdx} className="px-4 py-3.5 space-y-2">
              <SkeletonBar className="h-3.5 w-20" />
              <SkeletonBar className="h-7 w-24" />
              <SkeletonBar className="h-3 w-16 bg-neutral-100" />
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

export function FilterBarSkeleton({ items = 4 }: { items?: number }) {
  return (
    <div className="t2-card p-3" aria-busy="true" aria-label="Loading filters">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {Array.from({ length: items }).map((_, idx) => (
          <div key={idx} className="space-y-1.5">
            <SkeletonBar className="h-3 w-16" />
            <SkeletonBar className="h-8 w-full bg-neutral-100" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function TableSkeleton({
  columns = 6,
  rows = 6,
}: {
  columns?: number;
  rows?: number;
}) {
  return (
    <section className="t2-card overflow-hidden" aria-busy="true" aria-label="Loading table">
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse">
          <thead>
            <tr>
              {Array.from({ length: columns }).map((_, cIdx) => (
                <th key={cIdx} className="t2-table-th">
                  <SkeletonBar className="h-3.5 w-20" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }).map((_, rIdx) => (
              <tr key={rIdx}>
                {Array.from({ length: columns }).map((__, cIdx) => (
                  <td key={cIdx} className="t2-table-td">
                    <SkeletonBar
                      className={`h-4 ${
                        cIdx === 0 ? 'w-24' : cIdx === columns - 1 ? 'w-16 ml-auto' : 'w-28'
                      } bg-neutral-100`}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function CardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
      aria-busy="true"
      aria-label="Loading cards"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="t2-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <SkeletonBar className="h-3.5 w-20" />
            <SkeletonBar className="h-5 w-16 rounded-full" />
          </div>
          <SkeletonBar className="h-5 w-44" />
          <SkeletonBar className="h-3.5 w-32 bg-neutral-100" />
          <div className="pt-2 border-t border-neutral-100 flex items-center justify-between">
            <SkeletonBar className="h-4 w-24" />
            <SkeletonBar className="h-4 w-16 bg-neutral-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChartSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4" aria-busy="true" aria-label="Loading charts">
      <div className="t2-card p-4 lg:col-span-2 space-y-3">
        <div className="flex items-center justify-between">
          <SkeletonBar className="h-4 w-36" />
          <SkeletonBar className="h-3.5 w-20 bg-neutral-100" />
        </div>
        <SkeletonBar className="h-[220px] w-full bg-neutral-100 rounded-md" />
      </div>
      <div className="t2-card p-4 space-y-3">
        <SkeletonBar className="h-4 w-32" />
        <SkeletonBar className="h-[220px] w-full bg-neutral-100 rounded-md" />
      </div>
    </div>
  );
}
