'use client';

import React, { useState } from 'react';
import { Eye, EyeOff, Loader2, X } from 'lucide-react';

export function StatusBadge({
  status,
  className = '',
}: {
  status: string | null | undefined;
  className?: string;
}) {
  const key = (status ?? '').toLowerCase();
  let tone = 'bg-neutral-100 text-neutral-700';
  let dot = 'bg-neutral-400';

  if (['active', 'confirmed', 'completed', 'fully_paid', 'paid', 'available', 'sent', 'converted'].includes(key)) {
    tone = 'bg-success-50 text-success-700';
    dot = 'bg-success-600';
  } else if (['interested'].includes(key)) {
    tone = 'bg-[#ecfdf3] text-[#027a48]';
    dot = 'bg-[#12b76a]';
  } else if (['draft', 'enquiry', 'follow_up', 'partially_paid', 'upcoming', 'in_progress', 'pending', 'full', 'due_today'].includes(key)) {
    tone = 'bg-warning-50 text-warning-700';
    dot = 'bg-warning-600';
  } else if (['inactive', 'cancelled', 'closed', 'voided', 'overpaid_adjustment', 'lost', 'overdue'].includes(key)) {
    tone = 'bg-error-50 text-error-700';
    dot = 'bg-error-600';
  } else if (['owner'].includes(key)) {
    tone = 'bg-primary-50 text-primary-700';
    dot = 'bg-primary-500';
  } else if (['manager'].includes(key)) {
    tone = 'bg-[#eef2ff] text-[#3730a3]';
    dot = 'bg-[#4f46e5]';
  } else if (['team'].includes(key)) {
    tone = 'bg-neutral-100 text-neutral-700';
    dot = 'bg-neutral-500';
  }

  const labelMap: Record<string, string> = {
    not_applicable: 'Not applicable',
    partially_paid: 'Partially paid',
    fully_paid: 'Fully paid',
    in_progress: 'In progress',
    overpaid_adjustment: 'Adjustment',
    follow_up: 'Follow-up',
    due_today: 'Due today',
  };
  const label = key
    ? labelMap[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ')
    : '—';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${tone} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dot}`} aria-hidden="true" />
      {label}
    </span>
  );
}

export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function PasswordInput(props, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        {...props}
        ref={ref}
        type={visible ? 'text' : 'password'}
        className={`t2-input pr-10 ${props.className ?? ''}`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute inset-y-0 right-0 flex items-center px-2.5 text-neutral-400 hover:text-neutral-700"
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
});

export function StatCard({
  label,
  value,
  subtext,
  accent = false,
  icon,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  accent?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <div className="t2-card px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-neutral-500">{label}</p>
        {icon ? <div className="text-neutral-400">{icon}</div> : null}
      </div>
      <p
        className={`mt-1 text-3xl font-bold tabular-nums tracking-tight ${
          accent ? 'text-primary-600' : 'text-neutral-900'
        }`}
      >
        {value}
      </p>
      {subtext ? <p className="mt-0.5 text-xs text-neutral-500">{subtext}</p> : null}
    </div>
  );
}

/**
 * Compact horizontal CRM KPI cell used inside divided ledger strips.
 */
export function KpiCell({
  label,
  value,
  subtext,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  subtext?: string;
  tone?: 'default' | 'primary' | 'success' | 'warning';
}) {
  const color =
    tone === 'primary'
      ? 'text-primary-600'
      : tone === 'success'
        ? 'text-success-700'
        : tone === 'warning'
          ? 'text-warning-700'
          : 'text-neutral-900';
  return (
    <div className="px-4 py-3.5 min-w-0">
      <p className="text-sm text-neutral-500 truncate">{label}</p>
      <p className={`mt-1 text-3xl font-bold tabular-nums tracking-tight truncate ${color}`}>
        {value}
      </p>
      {subtext ? <p className="mt-0.5 text-xs text-neutral-500 truncate">{subtext}</p> : null}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  size = 'lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: 'md' | 'lg' | 'xl';
  children: React.ReactNode;
}) {
  if (!open) return null;
  const maxW = size === 'md' ? 'max-w-lg' : size === 'xl' ? 'max-w-4xl' : 'max-w-2xl';
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-neutral-950/45 p-4 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxW} rounded-lg bg-white shadow-xl border border-neutral-200 max-h-[92vh] flex flex-col`}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
          <h2 className="text-xl font-bold text-neutral-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 flex-1">{children}</div>
      </div>
    </div>
  );
}

export function Spinner({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 gap-2 text-neutral-500">
      <Loader2 className="h-5 w-5 animate-spin text-primary-500" />
      <span className="text-sm">{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="t2-card flex flex-col items-center justify-center px-6 py-12 text-center">
      <h3 className="text-xl font-bold text-neutral-900">{title}</h3>
      <p className="mt-1 max-w-md text-base text-neutral-500">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
