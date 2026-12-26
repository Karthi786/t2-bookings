'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Trash2, Edit3, Check, Ban, Loader2 } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { DestinationPicker } from '@/components/DestinationPicker';
import { Modal, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { useAuth } from '@/components/AuthProvider';
import { apiRequest, ApiError } from '@/lib/api';
import { computeEndDateFromDuration, formatDateRange, formatINR } from '@/lib/format';
import {
  PRICING_UNIT_LABELS,
  type DepartureStatus,
  type PackageCategory,
  type PackageDeparture,
  type PricingUnit,
  type TravelPackage,
} from '@/lib/types';

interface PackageCustomer {
  bookingId: string;
  bookingCode: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  primaryMobile: string;
  categoryName: string;
  travelStart: string | null;
  travelEnd: string | null;
  numberOfPersons: number;
  finalAgreedAmount: number;
  bookingStatus: string;
  programStatus: string;
}

interface PackageDetail extends TravelPackage {
  customers: PackageCustomer[];
}

export default function PackageDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useToast();
  const [pkg, setPkg] = useState<PackageDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [pkgDeleteOpen, setPkgDeleteOpen] = useState(false);
  const [deletingPkg, setDeletingPkg] = useState(false);

  // Add Category Modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catUnit, setCatUnit] = useState<PricingUnit>('per_person');
  const [catPrice, setCatPrice] = useState('');
  const [catGst, setCatGst] = useState('5');
  const [catDeleteTarget, setCatDeleteTarget] = useState<PackageCategory | null>(null);
  const [deletingCat, setDeletingCat] = useState(false);

  // Add Departure Modal
  const [depModalOpen, setDepModalOpen] = useState(false);
  const [depStart, setDepStart] = useState('');
  const [depEnd, setDepEnd] = useState('');
  const [depSeats, setDepSeats] = useState('');
  const [depStatus, setDepStatus] = useState<DepartureStatus>('available');
  const [depNotes, setDepNotes] = useState('');
  const [depDeleteTarget, setDepDeleteTarget] = useState<PackageDeparture | null>(null);
  const [deletingDep, setDeletingDep] = useState(false);

  // Edit Package Modal
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDest, setEditDest] = useState('');
  const [editDays, setEditDays] = useState('');
  const [editNights, setEditNights] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editItinerary, setEditItinerary] = useState('');
  const [saving, setSaving] = useState(false);

  const loadPackage = async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ package: PackageDetail }>(`/api/packages/${params.id}`);
      setPkg(data.package);
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to load package.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPackage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  const openEdit = () => {
    if (!pkg) return;
    setEditName(pkg.name);
    setEditDest(pkg.destination);
    setEditDays(pkg.durationDays !== null ? String(pkg.durationDays) : '');
    setEditNights(pkg.durationNights !== null ? String(pkg.durationNights) : '');
    setEditDesc(pkg.description);
    setEditItinerary(pkg.itinerary);
    setEditOpen(true);
  };

  const handleEditSave = async () => {
    if (!pkg) return;
    setSaving(true);
    try {
      await apiRequest(`/api/packages/${pkg.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          destination: editDest.trim(),
          durationDays: editDays ? Number(editDays) : null,
          durationNights: editNights ? Number(editNights) : null,
          description: editDesc,
          itinerary: editItinerary,
        }),
      });
      showToast('success', 'Package updated. Historical bookings remain unchanged.');
      setEditOpen(false);
      await loadPackage();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Failed to update package.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (status: 'active' | 'inactive' | 'draft') => {
    if (!pkg) return;
    try {
      await apiRequest(`/api/packages/${pkg.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      showToast('success', `Package status updated to ${status}.`);
      await loadPackage();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to change status.');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pkg) return;
    const base = Math.max(0, Number(catPrice) || 0);
    const gstPct = Math.max(0, Math.min(100, Number(catGst) || 0));
    const gstAmt = Math.round(base * gstPct) / 100;
    const total = Math.round((base + gstAmt) * 100) / 100;
    try {
      await apiRequest(`/api/packages/${pkg.id}/categories`, {
        method: 'POST',
        body: JSON.stringify({
          name: catName.trim(),
          pricingUnit: catUnit,
          price: total,
          description: gstPct > 0 ? `Base ₹${base} + GST ${gstPct}% (₹${gstAmt})` : '',
        }),
      });
      showToast('success', 'Category added.');
      setCatModalOpen(false);
      setCatName('');
      setCatPrice('');
      setCatGst('5');
      await loadPackage();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Failed to add category.');
    }
  };

  const handleDeleteCategory = async (cat: PackageCategory) => {
    if (!pkg) return;
    setDeletingCat(true);
    try {
      const res = await apiRequest<{ message?: string }>(
        `/api/packages/${pkg.id}/categories/${cat.id}`,
        { method: 'DELETE' }
      );
      showToast('success', res.message ?? 'Category removed.');
      setCatDeleteTarget(null);
      await loadPackage();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Cannot remove category.');
    } finally {
      setDeletingCat(false);
    }
  };

  const handleDeleteDeparture = async (dep: PackageDeparture) => {
    if (!pkg) return;
    setDeletingDep(true);
    try {
      const res = await apiRequest<{ message?: string }>(
        `/api/packages/${pkg.id}/departures/${dep.id}`,
        { method: 'DELETE' }
      );
      showToast('success', res.message ?? 'Departure date removed.');
      setDepDeleteTarget(null);
      await loadPackage();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Cannot remove departure date.');
    } finally {
      setDeletingDep(false);
    }
  };

  const handleAddDeparture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pkg) return;
    try {
      await apiRequest(`/api/packages/${pkg.id}/departures`, {
        method: 'POST',
        body: JSON.stringify({
          startDate: depStart,
          endDate: depEnd,
          availableSeats: depSeats.trim() === '' ? null : Number(depSeats),
          status: depStatus,
          notes: depNotes.trim(),
        }),
      });
      showToast('success', 'Departure date added.');
      setDepModalOpen(false);
      setDepStart('');
      setDepEnd('');
      setDepSeats('');
      setDepNotes('');
      await loadPackage();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Failed to add departure.');
    }
  };

  const handleDepartureStatus = async (dep: PackageDeparture, nextStatus: DepartureStatus) => {
    if (!pkg) return;
    try {
      await apiRequest(`/api/packages/${pkg.id}/departures/${dep.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      showToast('success', `Departure marked as ${nextStatus}.`);
      await loadPackage();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Failed to update departure.');
    }
  };

  const handleDeletePackage = async () => {
    if (!pkg) return;
    setDeletingPkg(true);
    try {
      const res = await apiRequest<{ message?: string }>(`/api/packages/${pkg.id}`, {
        method: 'DELETE',
      });
      showToast('success', res.message ?? 'Package deleted.');
      router.push('/packages');
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to delete package.');
      setDeletingPkg(false);
    }
  };

  const canManageDestructive = user?.role === 'owner' || user?.role === 'manager';

  return (
    <AppShell>
      {loading ? (
        <Spinner label="Loading package details..." />
      ) : !pkg ? (
        <p className="text-neutral-600">Package not found.</p>
      ) : (
        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="flex items-start gap-3">
              <Link href="/packages" className="t2-btn-ghost mt-1">
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-neutral-500">
                    {pkg.destination || 'No destination'}
                  </span>
                  <StatusBadge status={pkg.status} />
                </div>
                <h1 className="t2-page-title mt-0.5">{pkg.name}</h1>
                <p className="text-sm text-neutral-500 mt-0.5">
                  {pkg.durationDays ?? 0} days, {pkg.durationNights ?? 0} nights
                  {pkg.description ? ` — ${pkg.description}` : ''}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={openEdit} className="t2-btn-secondary">
                <Edit3 className="h-4 w-4" />
                Edit Package
              </button>
              {pkg.status !== 'active' ? (
                <button
                  type="button"
                  onClick={() => void handleStatusChange('active')}
                  className="t2-btn-primary"
                >
                  <Check className="h-4 w-4" />
                  Activate
                </button>
              ) : canManageDestructive ? (
                <button
                  type="button"
                  onClick={() => void handleStatusChange('inactive')}
                  className="t2-btn-danger"
                >
                  <Ban className="h-4 w-4" />
                  Deactivate
                </button>
              ) : null}
              {canManageDestructive ? (
                <button
                  type="button"
                  onClick={() => setPkgDeleteOpen(true)}
                  className="t2-btn-danger"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
              ) : null}
            </div>
          </div>

          {/* Categories */}
          <section className="t2-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="t2-section-title">Categories &amp; pricing</h2>
              <button
                type="button"
                onClick={() => setCatModalOpen(true)}
                className="t2-btn-secondary text-sm"
              >
                <Plus className="h-4 w-4" />
                Add Category
              </button>
            </div>
            {pkg.categories.length === 0 ? (
              <p className="text-sm text-neutral-500">No categories configured yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse">
                  <thead>
                    <tr>
                      <th className="t2-table-th">Category</th>
                      <th className="t2-table-th">Pricing Unit</th>
                      <th className="t2-table-th text-right">Price</th>
                      <th className="t2-table-th">Description</th>
                      <th className="t2-table-th">Status</th>
                      <th className="t2-table-th text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pkg.categories.map((c) => (
                      <tr key={c.id}>
                        <td className="t2-table-td font-bold">{c.name}</td>
                        <td className="t2-table-td">{PRICING_UNIT_LABELS[c.pricingUnit]}</td>
                        <td className="t2-table-td text-right font-bold tabular-nums">
                          {formatINR(c.price)}
                        </td>
                        <td className="t2-table-td text-sm text-neutral-500">{c.description || '—'}</td>
                        <td className="t2-table-td">
                          <StatusBadge status={c.isActive ? 'active' : 'inactive'} />
                        </td>
                        <td className="t2-table-td text-right">
                          {canManageDestructive ? (
                            <button
                              type="button"
                              onClick={() => setCatDeleteTarget(c)}
                              className="text-error-600 hover:underline text-sm inline-flex items-center gap-1"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </button>
                          ) : (
                            <span className="text-xs text-neutral-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Departures */}
          <section className="t2-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="t2-section-title">Available departure dates</h2>
              <button
                type="button"
                onClick={() => setDepModalOpen(true)}
                className="t2-btn-secondary text-sm"
              >
                <Plus className="h-4 w-4" />
                Add Departure Date
              </button>
            </div>
            {pkg.departures.length === 0 ? (
              <p className="text-sm text-neutral-500">No departure dates scheduled yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse">
                  <thead>
                    <tr>
                      <th className="t2-table-th">Travel Dates</th>
                      <th className="t2-table-th">Booked / Seats</th>
                      <th className="t2-table-th">Status</th>
                      <th className="t2-table-th">Notes</th>
                      <th className="t2-table-th text-right">Update Status</th>
                      <th className="t2-table-th text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pkg.departures.map((d) => (
                      <tr key={d.id}>
                        <td className="t2-table-td font-medium whitespace-nowrap">
                          {formatDateRange(d.startDate, d.endDate)}
                        </td>
                        <td className="t2-table-td tabular-nums">
                          {d.bookedSeats ?? 0}
                          {d.availableSeats !== null ? ` / ${d.availableSeats}` : ' (unlimited)'}
                        </td>
                        <td className="t2-table-td">
                          <StatusBadge status={d.status} />
                        </td>
                        <td className="t2-table-td text-sm text-neutral-500">{d.notes || '—'}</td>
                        <td className="t2-table-td text-right">
                          <select
                            value={d.status}
                            onChange={(e) =>
                              void handleDepartureStatus(d, e.target.value as DepartureStatus)
                            }
                            className="t2-input py-1 text-sm max-w-[140px] ml-auto"
                          >
                            <option value="available">Available</option>
                            <option value="full">Full</option>
                            <option value="closed">Closed</option>
                          </select>
                        </td>
                        <td className="t2-table-td text-right">
                          {canManageDestructive ? (
                            <button
                              type="button"
                              onClick={() => setDepDeleteTarget(d)}
                              className="text-error-600 hover:underline text-sm inline-flex items-center gap-1"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </button>
                          ) : (
                            <span className="text-xs text-neutral-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Registered Customers */}
          <section className="t2-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="t2-section-title">
                Registered customers ({pkg.customers.length})
              </h2>
              <Link href="/customers/new" className="t2-btn-primary text-sm">
                <Plus className="h-4 w-4" />
                Register Customer
              </Link>
            </div>
            {pkg.customers.length === 0 ? (
              <p className="text-sm text-neutral-500">No customers registered for this package yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse">
                  <thead>
                    <tr>
                      <th className="t2-table-th">Booking ID</th>
                      <th className="t2-table-th">Customer</th>
                      <th className="t2-table-th">Category</th>
                      <th className="t2-table-th">Travel Dates</th>
                      <th className="t2-table-th text-right">Pax</th>
                      <th className="t2-table-th text-right">Amount</th>
                      <th className="t2-table-th">Status</th>
                      <th className="t2-table-th text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pkg.customers.map((c) => (
                      <tr key={c.bookingId}>
                        <td className="t2-table-td font-bold">{c.bookingCode}</td>
                        <td className="t2-table-td">
                          <div className="font-medium">{c.customerName || 'Unnamed'}</div>
                          <div className="text-xs text-neutral-500">{c.primaryMobile || '—'}</div>
                        </td>
                        <td className="t2-table-td">{c.categoryName || '—'}</td>
                        <td className="t2-table-td whitespace-nowrap text-sm">
                          {formatDateRange(c.travelStart, c.travelEnd)}
                        </td>
                        <td className="t2-table-td text-right tabular-nums">{c.numberOfPersons}</td>
                        <td className="t2-table-td text-right tabular-nums font-medium">
                          {formatINR(c.finalAgreedAmount)}
                        </td>
                        <td className="t2-table-td">
                          <StatusBadge status={c.bookingStatus} />
                        </td>
                        <td className="t2-table-td text-right">
                          <Link
                            href={`/bookings/${c.bookingId}`}
                            className="text-sm font-medium text-primary-600 hover:underline"
                          >
                            View
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {pkg.itinerary ? (
            <section className="t2-card p-5 space-y-2">
              <h2 className="text-2xl font-bold text-neutral-900">Itinerary</h2>
              <p className="whitespace-pre-wrap text-base text-neutral-700">{pkg.itinerary}</p>
            </section>
          ) : null}

          {/* Modals */}
          <Modal open={catModalOpen} onClose={() => setCatModalOpen(false)} title="Add Pricing Category">
            <form onSubmit={handleAddCategory} className="space-y-4">
              <div>
                <label className="t2-label">Category Name *</label>
                <input
                  required
                  type="text"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  className="t2-input"
                  placeholder="e.g. Premium SUV"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="t2-label">Pricing Unit</label>
                  <select
                    value={catUnit}
                    onChange={(e) => setCatUnit(e.target.value as PricingUnit)}
                    className="t2-input"
                  >
                    <option value="per_person">Per Person</option>
                    <option value="per_couple">Per Couple</option>
                    <option value="per_vehicle">Per Vehicle</option>
                    <option value="fixed_group">Fixed Group</option>
                  </select>
                </div>
                <div>
                  <label className="t2-label">Base Price (₹) *</label>
                  <input
                    required
                    type="number"
                    min={0}
                    step="0.01"
                    value={catPrice}
                    onChange={(e) => setCatPrice(e.target.value)}
                    className="t2-input tabular-nums"
                  />
                </div>
                <div>
                  <label className="t2-label">GST (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={catGst}
                    onChange={(e) => setCatGst(e.target.value)}
                    className="t2-input tabular-nums"
                  />
                </div>
                <div className="col-span-2 rounded-md border border-neutral-200 bg-[#f8f9fb] px-3 py-2 flex justify-between items-center text-sm">
                  <span className="text-neutral-600">Total price (incl. GST)</span>
                  <strong className="text-lg tabular-nums text-neutral-900">
                    {formatINR(
                      Math.round(
                        ((Number(catPrice) || 0) * (1 + Math.max(0, Math.min(100, Number(catGst) || 0)) / 100)) *
                          100
                      ) / 100
                    )}
                  </strong>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCatModalOpen(false)} className="t2-btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="t2-btn-primary">
                  Save Category
                </button>
              </div>
            </form>
          </Modal>

          <Modal open={depModalOpen} onClose={() => setDepModalOpen(false)} title="Add Departure Date">
            <form onSubmit={handleAddDeparture} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="t2-label">Start Date *</label>
                  <input
                    required
                    type="date"
                    value={depStart}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setDepStart(nextStart);
                      if (nextStart) {
                        setDepEnd(
                          computeEndDateFromDuration(nextStart, pkg?.durationDays ?? 1)
                        );
                      }
                    }}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">End Date *</label>
                  <input
                    required
                    type="date"
                    value={depEnd}
                    onChange={(e) => setDepEnd(e.target.value)}
                    className="t2-input"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="t2-label">Available Seats (Optional)</label>
                  <input
                    type="number"
                    min={0}
                    value={depSeats}
                    onChange={(e) => setDepSeats(e.target.value)}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Status</label>
                  <select
                    value={depStatus}
                    onChange={(e) => setDepStatus(e.target.value as DepartureStatus)}
                    className="t2-input"
                  >
                    <option value="available">Available</option>
                    <option value="full">Full</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="t2-label">Notes</label>
                <input
                  type="text"
                  value={depNotes}
                  onChange={(e) => setDepNotes(e.target.value)}
                  className="t2-input"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setDepModalOpen(false)} className="t2-btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="t2-btn-primary">
                  Add Departure
                </button>
              </div>
            </form>
          </Modal>

          <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Package Details">
            <div className="space-y-4">
              <p className="rounded-lg bg-warning-50 border border-warning-500/30 px-3 py-2 text-xs text-warning-700">
                Editing package details updates future bookings only. Historical customer bookings keep their original snapshots.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="t2-label">Package Name</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="t2-input"
                  />
                </div>
                <div className="col-span-2">
                  <label className="t2-label">Destination</label>
                  <DestinationPicker value={editDest} onChange={setEditDest} />
                </div>
                <div>
                  <label className="t2-label">Days</label>
                  <input
                    type="number"
                    min={1}
                    value={editDays}
                    onChange={(e) => setEditDays(e.target.value)}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Nights</label>
                  <input
                    type="number"
                    min={0}
                    value={editNights}
                    onChange={(e) => setEditNights(e.target.value)}
                    className="t2-input"
                  />
                </div>
                <div className="col-span-2">
                  <label className="t2-label">Description</label>
                  <textarea
                    rows={3}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="t2-input"
                  />
                </div>
                <div className="col-span-2">
                  <label className="t2-label">Itinerary</label>
                  <textarea
                    rows={4}
                    value={editItinerary}
                    onChange={(e) => setEditItinerary(e.target.value)}
                    className="t2-input"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditOpen(false)} className="t2-btn-secondary">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleEditSave()}
                  className="t2-btn-primary"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Save Changes
                </button>
              </div>
            </div>
          </Modal>

          <Modal
            open={Boolean(catDeleteTarget)}
            onClose={() => !deletingCat && setCatDeleteTarget(null)}
            title="Confirm delete"
          >
            {catDeleteTarget ? (
              <div className="space-y-4">
                <p className="text-sm text-neutral-700">
                  Are you sure you want to remove the category{' '}
                  <span className="font-semibold text-neutral-900">{catDeleteTarget.name}</span>?
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={deletingCat}
                    onClick={() => setCatDeleteTarget(null)}
                    className="t2-btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deletingCat}
                    onClick={() => void handleDeleteCategory(catDeleteTarget)}
                    className="t2-btn-danger"
                  >
                    {deletingCat ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Confirm delete
                  </button>
                </div>
              </div>
            ) : null}
          </Modal>

          <Modal
            open={Boolean(depDeleteTarget)}
            onClose={() => !deletingDep && setDepDeleteTarget(null)}
            title="Confirm delete"
          >
            {depDeleteTarget ? (
              <div className="space-y-4">
                <p className="text-sm text-neutral-700">
                  Are you sure you want to remove the departure date{' '}
                  <span className="font-semibold text-neutral-900">
                    {formatDateRange(depDeleteTarget.startDate, depDeleteTarget.endDate)}
                  </span>
                  ?
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={deletingDep}
                    onClick={() => setDepDeleteTarget(null)}
                    className="t2-btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deletingDep}
                    onClick={() => void handleDeleteDeparture(depDeleteTarget)}
                    className="t2-btn-danger"
                  >
                    {deletingDep ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Confirm delete
                  </button>
                </div>
              </div>
            ) : null}
          </Modal>

          <Modal
            open={pkgDeleteOpen}
            onClose={() => !deletingPkg && setPkgDeleteOpen(false)}
            title="Confirm delete"
          >
            <div className="space-y-4">
              <p className="text-sm text-neutral-700">
                Are you sure you want to permanently delete{' '}
                <span className="font-semibold text-neutral-900">{pkg.name}</span>? All categories,
                departure dates, and bookings associated with this package will be deleted
                permanently.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={deletingPkg}
                  onClick={() => setPkgDeleteOpen(false)}
                  className="t2-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingPkg}
                  onClick={() => void handleDeletePackage()}
                  className="t2-btn-danger"
                >
                  {deletingPkg ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Confirm delete
                </button>
              </div>
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}
