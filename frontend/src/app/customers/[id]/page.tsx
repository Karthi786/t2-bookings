'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Edit3, Loader2, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { Modal, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { useAuth } from '@/components/AuthProvider';
import { apiRequest, ApiError } from '@/lib/api';
import { formatDateRange, formatINR } from '@/lib/format';
import { CUSTOMER_SOURCE_LABELS, type CustomerSource } from '@/lib/types';

interface CustomerDetail {
  id: string;
  customerCode: string;
  fullName: string;
  primaryMobile: string;
  whatsappNumber: string;
  email: string;
  alternateMobile: string;
  customerType: string | null;
  description: string;
  internalNotes: string;
  specialRequirements: string;
  customerSource: CustomerSource | null;
  paymentQrShared: boolean | null;
  bookings: Array<{
    id: string;
    bookingCode: string;
    packageName: string;
    destination: string;
    categoryName: string;
    travelStart: string | null;
    travelEnd: string | null;
    numberOfPersons: number | null;
    finalAgreedAmount: number;
    bookingStatus: string;
    programStatus: string;
    paymentSummary: {
      netReceived: number;
      outstandingBalance: number;
      paymentStatus: string;
    };
  }>;
}

export default function CustomerDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useToast();
  const canManageDestructive = user?.role === 'owner' || user?.role === 'manager';
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const [editOpen, setEditOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    primaryMobile: '',
    whatsappNumber: '',
    email: '',
    alternateMobile: '',
    internalNotes: '',
    specialRequirements: '',
  });

  const load = async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ customer: CustomerDetail }>(`/api/customers/${params.id}`);
      setCustomer(data.customer);
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to load customer.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  const openEdit = () => {
    if (!customer) return;
    setForm({
      fullName: customer.fullName,
      primaryMobile: customer.primaryMobile,
      whatsappNumber: customer.whatsappNumber,
      email: customer.email,
      alternateMobile: customer.alternateMobile,
      internalNotes: customer.internalNotes,
      specialRequirements: customer.specialRequirements,
    });
    setEditOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) return;
    setSaving(true);
    try {
      await apiRequest(`/api/customers/${customer.id}`, {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      showToast('success', 'Customer profile updated.');
      setEditOpen(false);
      await load();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Update failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell>
      {loading ? (
        <Spinner label="Loading customer profile..." />
      ) : !customer ? (
        <p>Customer not found.</p>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="flex items-start gap-3">
              <Link href="/customers" className="t2-btn-ghost mt-1">
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div>
                <p className="text-sm font-medium text-neutral-500">
                  {customer.customerCode}
                </p>
                <h1 className="t2-page-title">
                  {customer.fullName || 'Unnamed customer draft'}
                </h1>
                <p className="text-sm text-neutral-500 mt-0.5">
                  {customer.primaryMobile || 'No mobile'}{customer.email ? `, ${customer.email}` : ''}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={openEdit} className="t2-btn-secondary">
                <Edit3 className="h-4 w-4" />
                Edit Customer
              </button>
              {canManageDestructive ? (
                <button type="button" onClick={() => setDeleteOpen(true)} className="t2-btn-danger">
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
              ) : null}
              <Link
                href={`/customers/new?customerId=${customer.id}`}
                className="t2-btn-primary"
              >
                <Plus className="h-4 w-4" />
                Add Another Booking
              </Link>
            </div>
          </div>

          {/* Personal Info Card */}
          <section className="t2-card p-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="t2-field-label">Primary mobile</p>
              <p className="mt-1 t2-field-value">{customer.primaryMobile || '—'}</p>
            </div>
            <div>
              <p className="t2-field-label">WhatsApp number</p>
              <p className="mt-1 t2-field-value">{customer.whatsappNumber || '—'}</p>
            </div>
            <div>
              <p className="t2-field-label">Alternate number</p>
              <p className="mt-1 t2-field-value">{customer.alternateMobile || '—'}</p>
            </div>
            <div>
              <p className="t2-field-label">Customer source</p>
              <p className="mt-1 t2-field-value">
                {customer.customerSource ? CUSTOMER_SOURCE_LABELS[customer.customerSource] : '—'}
              </p>
            </div>
            {customer.specialRequirements ? (
              <div className="sm:col-span-2">
                <p className="text-xs font-bold uppercase text-neutral-400">Special Requirements</p>
                <p className="mt-1 text-sm text-neutral-700">{customer.specialRequirements}</p>
              </div>
            ) : null}
            {customer.internalNotes ? (
              <div className="sm:col-span-2">
                <p className="text-xs font-bold uppercase text-neutral-400">Internal Notes</p>
                <p className="mt-1 text-sm text-neutral-700">{customer.internalNotes}</p>
              </div>
            ) : null}
          </section>

          {/* Bookings List */}
          <section className="t2-card overflow-hidden">
            <div className="border-b border-neutral-200 px-5 py-4">
              <h2 className="t2-section-title">
                Bookings ({customer.bookings.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr>
                    <th className="t2-table-th">Booking ID</th>
                    <th className="t2-table-th">Package / Destination</th>
                    <th className="t2-table-th">Category</th>
                    <th className="t2-table-th">Travel Dates</th>
                    <th className="t2-table-th text-right">Pax</th>
                    <th className="t2-table-th text-right">Value</th>
                    <th className="t2-table-th text-right">Received</th>
                    <th className="t2-table-th text-right">Balance</th>
                    <th className="t2-table-th">Status</th>
                    <th className="t2-table-th text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {customer.bookings.map((b) => (
                    <tr key={b.id} className="hover:bg-neutral-50">
                      <td className="t2-table-td font-bold whitespace-nowrap">{b.bookingCode}</td>
                      <td className="t2-table-td">
                        <div className="font-medium">{b.packageName || '—'}</div>
                        <div className="text-xs text-neutral-500">{b.destination || '—'}</div>
                      </td>
                      <td className="t2-table-td">{b.categoryName || '—'}</td>
                      <td className="t2-table-td whitespace-nowrap text-sm">
                        {formatDateRange(b.travelStart, b.travelEnd)}
                      </td>
                      <td className="t2-table-td text-right tabular-nums">
                        {b.numberOfPersons ?? 0}
                      </td>
                      <td className="t2-table-td text-right tabular-nums font-medium">
                        {formatINR(b.finalAgreedAmount)}
                      </td>
                      <td className="t2-table-td text-right tabular-nums text-success-700">
                        {formatINR(b.paymentSummary.netReceived)}
                      </td>
                      <td className="t2-table-td text-right tabular-nums font-bold text-primary-600">
                        {formatINR(b.paymentSummary.outstandingBalance)}
                      </td>
                      <td className="t2-table-td">
                        <div className="flex flex-wrap gap-1">
                          <StatusBadge status={b.bookingStatus} />
                          <StatusBadge status={b.programStatus} />
                        </div>
                      </td>
                      <td className="t2-table-td text-right">
                        <Link
                          href={`/bookings/${b.id}`}
                          className="text-sm font-medium text-primary-600 hover:underline whitespace-nowrap"
                        >
                          Manage Booking
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Customer Profile">
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="t2-label">Full Name</label>
                  <input
                    type="text"
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Primary Mobile</label>
                  <input
                    type="tel"
                    value={form.primaryMobile}
                    onChange={(e) => setForm({ ...form, primaryMobile: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">WhatsApp Number</label>
                  <input
                    type="tel"
                    value={form.whatsappNumber}
                    onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Alternate Mobile</label>
                  <input
                    type="tel"
                    value={form.alternateMobile}
                    onChange={(e) => setForm({ ...form, alternateMobile: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="t2-label">Special Requirements</label>
                  <textarea
                    rows={2}
                    value={form.specialRequirements}
                    onChange={(e) => setForm({ ...form, specialRequirements: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="t2-label">Internal Notes</label>
                  <textarea
                    rows={2}
                    value={form.internalNotes}
                    onChange={(e) => setForm({ ...form, internalNotes: e.target.value })}
                    className="t2-input"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditOpen(false)} className="t2-btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="t2-btn-primary">
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Save Changes
                </button>
              </div>
            </form>
          </Modal>

          <Modal
            open={deleteOpen}
            onClose={() => !deleting && setDeleteOpen(false)}
            title="Confirm delete"
          >
            <div className="space-y-4">
              <p className="text-sm text-neutral-700">
                Are you sure you want to permanently delete{' '}
                <span className="font-semibold text-neutral-900">
                  {customer.fullName || customer.customerCode}
                </span>{' '}
                ({customer.customerCode})? Their bookings and payment records will be removed, and{' '}
                {customer.customerCode} will never be reassigned to another customer.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeleteOpen(false)}
                  className="t2-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    setDeleting(true);
                    try {
                      const res = await apiRequest<{ message?: string }>(
                        `/api/customers/${customer.id}`,
                        { method: 'DELETE' }
                      );
                      showToast('success', res.message ?? 'Customer deleted.');
                      router.push('/customers');
                    } catch (err) {
                      showToast(
                        'error',
                        err instanceof ApiError ? err.message : 'Unable to delete customer.'
                      );
                      setDeleting(false);
                    }
                  }}
                  className="t2-btn-danger"
                >
                  {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Confirm
                </button>
              </div>
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}
