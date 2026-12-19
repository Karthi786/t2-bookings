'use client';

import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { formatINR } from '@/lib/format';
import type { AnalyticsRow } from '@/lib/types';

function formatCompactINR(value: number): string {
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(1)}Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${Math.round(value / 1000)}k`;
  return `₹${Math.round(value)}`;
}

const STATUS_COLORS = {
  fully_paid: '#16a34a',
  partially_paid: '#d97706',
  pending: '#e51a35',
};

export function AnalyticsCharts({
  rows,
  groupBy = 'destination',
}: {
  rows: AnalyticsRow[];
  groupBy?: 'destination' | 'package';
}) {
  const barData = useMemo(() => {
    const map = new Map<
      string,
      { name: string; value: number; received: number; balance: number; bookings: number }
    >();

    for (const r of rows) {
      if (r.bookingStatus === 'cancelled') continue;
      const rawKey =
        groupBy === 'package'
          ? r.packageName || 'Unassigned'
          : r.destination || 'Unassigned';
      const existing = map.get(rawKey) ?? {
        name: rawKey.length > 16 ? `${rawKey.slice(0, 15)}…` : rawKey,
        value: 0,
        received: 0,
        balance: 0,
        bookings: 0,
      };
      existing.value += Number(r.finalAgreedAmount || 0);
      existing.received += Number(r.netReceived || 0);
      existing.balance += Number(r.outstandingBalance || 0);
      existing.bookings += 1;
      map.set(rawKey, existing);
    }

    return Array.from(map.values())
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [rows, groupBy]);

  const statusData = useMemo(() => {
    const buckets = {
      fully_paid: { key: 'fully_paid', name: 'Fully paid', count: 0, amount: 0 },
      partially_paid: { key: 'partially_paid', name: 'Partially paid', count: 0, amount: 0 },
      pending: { key: 'pending', name: 'Pending', count: 0, amount: 0 },
    };

    for (const r of rows) {
      if (r.bookingStatus === 'cancelled') continue;
      if (r.paymentStatus === 'fully_paid' || r.paymentStatus === 'overpaid_adjustment') {
        buckets.fully_paid.count += 1;
        buckets.fully_paid.amount += Number(r.finalAgreedAmount || 0);
      } else if (r.paymentStatus === 'partially_paid') {
        buckets.partially_paid.count += 1;
        buckets.partially_paid.amount += Number(r.finalAgreedAmount || 0);
      } else {
        buckets.pending.count += 1;
        buckets.pending.amount += Number(r.finalAgreedAmount || 0);
      }
    }

    return Object.values(buckets).filter((b) => b.count > 0);
  }, [rows]);

  if (rows.length === 0) return null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Bar Graph: Revenue vs Collected vs Balance */}
      <section className="t2-card p-4 lg:col-span-8 flex flex-col">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-base font-bold text-neutral-900">
              Revenue by {groupBy === 'package' ? 'package' : 'destination'}
            </h2>
            <p className="text-xs text-neutral-500">
              Agreed value compared to received payments and balance due
            </p>
          </div>
          <span className="text-xs text-neutral-400">
            Top {barData.length} {groupBy === 'package' ? 'packages' : 'destinations'}
          </span>
        </div>

        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barData}
              margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              barGap={3}
              barCategoryGap="24%"
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e5ea" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 12, fill: '#525866' }}
                axisLine={{ stroke: '#e2e5ea' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactINR}
                tick={{ fontSize: 11, fill: '#6b7280' }}
                axisLine={false}
                tickLine={false}
                width={58}
              />
              <Tooltip
                cursor={{ fill: '#f3f4f6' }}
                formatter={(val: unknown, name: unknown) => [
                  formatINR(Number(val ?? 0)),
                  String(name ?? ''),
                ]}
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e5ea',
                  borderRadius: '6px',
                  fontSize: '12px',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
                }}
              />
              <Legend
                iconType="square"
                iconSize={9}
                wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
              />
              <Bar dataKey="value" name="Agreed value" fill="#1d2430" radius={[3, 3, 0, 0]} maxBarSize={32} />
              <Bar dataKey="received" name="Received" fill="#16a34a" radius={[3, 3, 0, 0]} maxBarSize={32} />
              <Bar dataKey="balance" name="Balance" fill="#e51a35" radius={[3, 3, 0, 0]} maxBarSize={32} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Donut Chart: Payment Status Breakdown */}
      <section className="t2-card p-4 lg:col-span-4 flex flex-col">
        <div className="mb-3">
          <h2 className="text-base font-bold text-neutral-900">Payment status</h2>
          <p className="text-xs text-neutral-500">Breakdown across filtered bookings</p>
        </div>

        <div className="h-[175px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={statusData}
                dataKey="count"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={48}
                outerRadius={72}
                paddingAngle={2}
              >
                {statusData.map((entry) => (
                  <Cell
                    key={entry.key}
                    fill={STATUS_COLORS[entry.key as keyof typeof STATUS_COLORS]}
                  />
                ))}
              </Pie>
              <Tooltip
                formatter={(val: unknown, name: unknown) => [
                  `${Number(val ?? 0)} booking(s)`,
                  String(name ?? ''),
                ]}
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e5ea',
                  borderRadius: '6px',
                  fontSize: '12px',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-2 border-t border-neutral-100 pt-2.5 space-y-1.5 text-sm">
          {statusData.map((entry) => (
            <div key={entry.key} className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-sm shrink-0"
                  style={{
                    backgroundColor: STATUS_COLORS[entry.key as keyof typeof STATUS_COLORS],
                  }}
                />
                <span className="text-neutral-700 truncate">{entry.name}</span>
              </div>
              <div className="text-right tabular-nums shrink-0">
                <span className="font-bold text-neutral-900">{entry.count}</span>
                <span className="text-xs text-neutral-400 ml-1.5">({formatINR(entry.amount)})</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
