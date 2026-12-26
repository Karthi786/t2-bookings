'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Loader2,
  MessageSquarePlus,
  Trash2,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { DestinationPicker } from '@/components/DestinationPicker';
import { Modal, Spinner, StatusBadge } from '@/components/ui';
import { useAuth } from '@/components/AuthProvider';
import { useToast } from '@/components/ToastProvider';
import { apiRequest, ApiError } from '@/lib/api';
import { formatDate, formatDateRange, formatDateTime } from '@/lib/format';
import {
  CUSTOMER_SOURCE_LABELS,
  ENQUIRY_STATUSES,
  ENQUIRY_STATUS_LABELS,
  type CustomerSource,
  type EnquiryActivity,
  type EnquiryDuplicateMatches,
  type EnquiryRecord,
  type EnquiryStatus,
  type TravelPackage,
} from '@/lib/types';

interface EmployeeOption {
  id: string;
  fullName: string;
  role: string;
}

export default function EnquiryDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [enquiry, setEnquiry] = useState<EnquiryRecord | null>(null);
  const [activities, setActivities] = useState<EnquiryActivity[]>([]);
  const [duplicates, setDuplicates] = useState<EnquiryDuplicateMatches>({
    enquiries: [],
    customers: [],
  });
  const [packages, setPackages] = useState<TravelPackage[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [noteText, setNoteText] = useState('');
  const [addingNote, setAddingNote] = useState(false);

  const [followUpDraft, setFollowUpDraft] = useState('');
  const [savingFollowUp, setSavingFollowUp] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    fullName: '',
    mobileNumber: '',
    interestedDestination: '',
    interestedPackageId: '',
    interestedDepartureId: '',
    numberOfPersons: '',
    enquirySource: '' as '' | CustomerSource,
    status: '' as '' | EnquiryStatus,
    notes: '',
  });

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canManageAll = user?.role === 'owner' || user?.role === 'manager';

  const loadEnquiry = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{
        enquiry: EnquiryRecord;
        activities: EnquiryActivity[];
        duplicates: EnquiryDuplicateMatches;
      }>(`/api/enquiries/${params.id}`);
      setEnquiry(data.enquiry);
      setActivities(data.activities);
      setDuplicates(data.duplicates);
      setFollowUpDraft(data.enquiry.nextFollowUpDate ?? '');
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to load enquiry.');
    } finally {
      setLoading(false);
    }
  }, [params.id, showToast]);

  useEffect(() => {
    void loadEnquiry();
    apiRequest<{ packages: TravelPackage[] }>('/api/packages')
      .then((res) => setPackages(res.packages))
      .catch(() => {
        // Optional dropdown
      });
    if (canManageAll) {
      apiRequest<{ employees: EmployeeOption[] }>('/api/auth/employees')
        .then((res) => setEmployees(res.employees))
        .catch(() => {
          // Optional dropdown
        });
    }
  }, [loadEnquiry, canManageAll]);

  const openEdit = () => {
    if (!enquiry) return;
    setEditForm({
      fullName: enquiry.fullName,
      mobileNumber: enquiry.mobileNumber,
      interestedDestination: enquiry.interestedDestination,
      interestedPackageId: enquiry.interestedPackageId ?? '',
      interestedDepartureId: enquiry.interestedDepartureId ?? '',
      numberOfPersons: enquiry.numberOfPersons ? String(enquiry.numberOfPersons) : '',
      enquirySource: enquiry.enquirySource ?? '',
      status: enquiry.status,
      notes: enquiry.notes,
    });
    setEditOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiry) return;
    if (!editForm.status || !ENQUIRY_STATUSES.includes(editForm.status)) {
      showToast('error', 'Please select a valid enquiry status.');
      return;
    }
    setSavingEdit(true);
    try {
      await apiRequest(`/api/enquiries/${enquiry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editForm.fullName.trim() || null,
          mobileNumber: editForm.mobileNumber.trim() || null,
          interestedDestination: editForm.interestedDestination.trim() || null,
          interestedPackageId: editForm.interestedPackageId || null,
          interestedDepartureId:
            editForm.interestedPackageId && editForm.interestedDepartureId
              ? editForm.interestedDepartureId
              : null,
          numberOfPersons: editForm.numberOfPersons.trim()
            ? Number(editForm.numberOfPersons)
            : null,
          enquirySource: editForm.enquirySource || null,
          status: editForm.status,
          notes: editForm.notes.trim(),
        }),
      });
      showToast('success', 'Enquiry updated.');
      setEditOpen(false);
      await loadEnquiry();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to update enquiry.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleStatusChange = async (nextStatus: EnquiryStatus) => {
    if (!enquiry || nextStatus === enquiry.status) return;
    try {
      await apiRequest(`/api/enquiries/${enquiry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      showToast('success', `Status updated to ${ENQUIRY_STATUS_LABELS[nextStatus]}.`);
      await loadEnquiry();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to update status.');
    }
  };

  const handleFollowUpSave = async () => {
    if (!enquiry) return;
    setSavingFollowUp(true);
    try {
      await apiRequest(`/api/enquiries/${enquiry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ nextFollowUpDate: followUpDraft || null }),
      });
      showToast('success', followUpDraft ? 'Follow-up date updated.' : 'Follow-up date cleared.');
      await loadEnquiry();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to update follow-up date.');
    } finally {
      setSavingFollowUp(false);
    }
  };

  const handleReassign = async (employeeId: string) => {
    if (!enquiry || !employeeId || employeeId === enquiry.assignedEmployeeId) return;
    try {
      await apiRequest(`/api/enquiries/${enquiry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedEmployeeId: employeeId }),
      });
      showToast('success', 'Enquiry reassigned.');
      await loadEnquiry();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to reassign enquiry.');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiry || !noteText.trim()) return;
    setAddingNote(true);
    try {
      await apiRequest(`/api/enquiries/${enquiry.id}/notes`, {
        method: 'POST',
        body: JSON.stringify({ note: noteText.trim() }),
      });
      setNoteText('');
      showToast('success', 'Note added.');
      await loadEnquiry();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to add note.');
    } finally {
      setAddingNote(false);
    }
  };

  const handleDelete = async () => {
    if (!enquiry) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/enquiries/${enquiry.id}`, { method: 'DELETE' });
      showToast('success', 'Enquiry deleted.');
      router.push('/enquiries');
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to delete enquiry.');
      setDeleting(false);
    }
  };

  const isTerminal = enquiry?.status === 'converted' || enquiry?.status === 'lost';
  const hasDuplicates = duplicates.enquiries.length > 0 || duplicates.customers.length > 0;

  return (
    <AppShell>
      {loading ? (
        <div className="t2-card">
          <Spinner label="Loading enquiry..." />
        </div>
      ) : !enquiry ? (
        <div className="t2-card p-6 text-center space-y-3">
          <p className="text-neutral-700 font-medium">Enquiry not found or access denied.</p>
          <Link href="/enquiries" className="t2-btn-secondary">
            Back to Enquiries
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Header Card */}
          <div className="t2-card p-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <Link href="/enquiries" className="t2-btn-ghost mt-0.5">
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-neutral-500 tabular-nums">
                    {enquiry.enquiryCode}
                  </span>
                  <StatusBadge status={enquiry.status} />
                  {enquiry.followUpBucket === 'overdue' ? (
                    <StatusBadge status="overdue" />
                  ) : enquiry.followUpBucket === 'due_today' ? (
                    <StatusBadge status="due_today" />
                  ) : null}
                </div>
                <h1 className="t2-page-title">
                  {enquiry.fullName || 'Unnamed enquiry'}
                </h1>
                <p className="text-sm text-neutral-500">
                  Created {formatDate(enquiry.createdAt)} · Assigned to {enquiry.assignedEmployeeName}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Update enquiry status"
                value={enquiry.status}
                onChange={(e) => void handleStatusChange(e.target.value as EnquiryStatus)}
                className="t2-input py-1.5 text-sm w-auto min-w-[140px]"
              >
                {ENQUIRY_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {ENQUIRY_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>

              <button type="button" onClick={openEdit} className="t2-btn-secondary">
                <Edit3 className="h-4 w-4" />
                Edit
              </button>

              {canManageAll ? (
                <button
                  type="button"
                  onClick={() => setDeleteOpen(true)}
                  className="t2-btn-danger"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
              ) : null}

              {enquiry.status !== 'converted' ? (
                <Link
                  href={`/customers/new?enquiryId=${enquiry.id}`}
                  className="t2-btn-primary"
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  Convert to Booking
                </Link>
              ) : enquiry.convertedBookingId ? (
                <Link
                  href={`/bookings/${enquiry.convertedBookingId}`}
                  className="t2-btn-primary bg-success-600 hover:bg-success-700"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  View Booking{enquiry.convertedBookingCode ? ` (${enquiry.convertedBookingCode})` : ''}
                </Link>
              ) : null}
            </div>
          </div>

          {/* 4-Stage Pipeline Bar */}
          <div className="t2-card p-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {ENQUIRY_STATUSES.map((st) => {
                const active = enquiry.status === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => void handleStatusChange(st)}
                    className={`rounded-md px-2 py-2 text-xs sm:text-sm font-medium transition-colors text-center ${
                      active
                        ? st === 'converted'
                          ? 'bg-success-600 text-white'
                          : st === 'lost'
                            ? 'bg-error-600 text-white'
                            : 'bg-primary-500 text-white'
                        : 'bg-neutral-50 text-neutral-600 hover:bg-neutral-100 border border-neutral-200'
                    }`}
                  >
                    {ENQUIRY_STATUS_LABELS[st]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Duplicate Alert */}
          {hasDuplicates ? (
            <div className="rounded-lg border border-warning-500/50 bg-warning-50 px-4 py-3 space-y-2 text-sm">
              <div className="flex items-center gap-2 font-medium text-warning-700">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Duplicate mobile number detected</span>
              </div>
              {duplicates.customers.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 text-xs pl-6">
                  <span>
                    Customer <strong>{c.customerCode}</strong> — {c.fullName || 'Unnamed'} ({c.primaryMobile})
                  </span>
                  <Link href={`/customers/${c.id}`} className="text-primary-600 font-medium hover:underline">
                    View customer
                  </Link>
                </div>
              ))}
              {duplicates.enquiries.map((e) => (
                <div
                  key={`${e.enquiryCode}-${e.createdAt}`}
                  className="flex items-center justify-between gap-2 text-xs pl-6"
                >
                  <span className="inline-flex items-center gap-1.5 flex-wrap">
                    Enquiry <strong>{e.enquiryCode}</strong> — {e.fullName || 'Unnamed'} ({e.assignedEmployeeName})
                    <StatusBadge status={e.status} />
                  </span>
                  {e.canOpen && e.id ? (
                    <Link href={`/enquiries/${e.id}`} className="text-primary-600 font-medium hover:underline">
                      Open enquiry
                    </Link>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Left column: Details + Follow-up */}
            <div className="lg:col-span-2 space-y-5">
              <section className="t2-card p-5 space-y-4">
                <h2 className="t2-section-title">Enquiry details</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <p className="t2-field-label">Customer name</p>
                    <p className="t2-field-value">{enquiry.fullName || '—'}</p>
                  </div>
                  <div>
                    <p className="t2-field-label">Mobile / WhatsApp</p>
                    <p className="t2-field-value tabular-nums">{enquiry.mobileNumber || '—'}</p>
                  </div>
                  <div>
                    <p className="t2-field-label">Interested destination</p>
                    <p className="t2-field-value">{enquiry.interestedDestination || '—'}</p>
                  </div>
                  <div>
                    <p className="t2-field-label">Interested package</p>
                    <p className="t2-field-value">{enquiry.interestedPackageName || '—'}</p>
                  </div>
                  <div>
                    <p className="t2-field-label">Number of persons</p>
                    <p className="t2-field-value tabular-nums">
                      {enquiry.numberOfPersons ? `${enquiry.numberOfPersons} pax` : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="t2-field-label">Expected travel date (Batch)</p>
                    <p className="t2-field-value tabular-nums">
                      {enquiry.expectedTravelDate
                        ? formatDateRange(enquiry.expectedTravelDate, enquiry.expectedTravelEndDate)
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="t2-field-label">Enquiry source</p>
                    <p className="t2-field-value">
                      {enquiry.enquirySource
                        ? CUSTOMER_SOURCE_LABELS[enquiry.enquirySource]
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="t2-field-label">Assigned employee</p>
                    {canManageAll && employees.length > 0 ? (
                      <select
                        value={enquiry.assignedEmployeeId}
                        onChange={(e) => void handleReassign(e.target.value)}
                        className="t2-input py-1 text-sm mt-0.5"
                      >
                        {employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.fullName} ({emp.role})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="t2-field-value">{enquiry.assignedEmployeeName}</p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <p className="t2-field-label">Notes / Description</p>
                    <p className="text-base text-neutral-800 whitespace-pre-wrap mt-0.5">
                      {enquiry.notes || '—'}
                    </p>
                  </div>
                </div>
              </section>

              {/* Follow-up Scheduler */}
              <section className="t2-card p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-neutral-500" />
                  <h2 className="t2-section-title">Follow-up reminder</h2>
                </div>
                {isTerminal ? (
                  <p className="text-sm text-neutral-600 bg-neutral-50 border border-neutral-200 rounded-md px-3 py-2.5">
                    Follow-up reminders are stopped because this enquiry is{' '}
                    <strong>{ENQUIRY_STATUS_LABELS[enquiry.status]}</strong>.
                    {enquiry.convertedAt ? ` Converted on ${formatDateTime(enquiry.convertedAt)}.` : ''}
                  </p>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                    <div className="flex-1 max-w-xs">
                      <label htmlFor="next-followup-input" className="t2-label">
                        Next follow-up date
                      </label>
                      <input
                        id="next-followup-input"
                        type="date"
                        value={followUpDraft}
                        onChange={(e) => setFollowUpDraft(e.target.value)}
                        className="t2-input"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={savingFollowUp}
                      onClick={() => void handleFollowUpSave()}
                      className="t2-btn-secondary"
                    >
                      {savingFollowUp ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Save date
                    </button>
                  </div>
                )}
              </section>
            </div>

            {/* Right column: Activity History & Notes */}
            <section className="t2-card p-5 space-y-4">
              <h2 className="t2-section-title">Activity &amp; notes</h2>
              <form onSubmit={(e) => void handleAddNote(e)} className="space-y-2">
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Add call note or customer update..."
                  className="t2-input text-sm"
                />
                <button
                  type="submit"
                  disabled={addingNote || !noteText.trim()}
                  className="t2-btn-secondary w-full text-sm"
                >
                  {addingNote ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                  )}
                  Add note
                </button>
              </form>

              <div className="space-y-3 border-t border-neutral-100 pt-3 max-h-[460px] overflow-y-auto">
                {activities.length === 0 ? (
                  <p className="text-sm text-neutral-500">No activity recorded yet.</p>
                ) : (
                  activities.map((a) => (
                    <div
                      key={a.id}
                      className="border-l-2 border-neutral-200 pl-3 py-0.5 space-y-0.5"
                    >
                      <p className="text-sm text-neutral-800 whitespace-pre-wrap">{a.summary}</p>
                      <p className="text-xs text-neutral-400">
                        {a.actorName} · {formatDateTime(a.createdAt)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Edit Modal */}
          <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit enquiry">
            <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="t2-label">Customer name</label>
                  <input
                    type="text"
                    maxLength={180}
                    value={editForm.fullName}
                    onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Mobile / WhatsApp</label>
                  <input
                    type="tel"
                    maxLength={32}
                    value={editForm.mobileNumber}
                    onChange={(e) => setEditForm({ ...editForm, mobileNumber: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Interested destination</label>
                  <DestinationPicker
                    value={editForm.interestedDestination}
                    onChange={(val) => setEditForm({ ...editForm, interestedDestination: val })}
                  />
                </div>
                <div>
                  <label className="t2-label">Interested package</label>
                  <select
                    value={editForm.interestedPackageId}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        interestedPackageId: e.target.value,
                        interestedDepartureId: '',
                      })
                    }
                    className="t2-input"
                  >
                    <option value="">None</option>
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.destination || 'No destination'})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="t2-label">Expected travel date (Batch)</label>
                  <select
                    disabled={!editForm.interestedPackageId}
                    value={editForm.interestedDepartureId}
                    onChange={(e) =>
                      setEditForm({ ...editForm, interestedDepartureId: e.target.value })
                    }
                    className="t2-input"
                  >
                    <option value="">
                      {!editForm.interestedPackageId ? 'Select a package first' : 'Select available batch'}
                    </option>
                    {(
                      packages.find((p) => p.id === editForm.interestedPackageId)?.departures ?? []
                    )
                      .filter((d) => d.isActive)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {formatDateRange(d.startDate, d.endDate)}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="t2-label">Number of persons</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={editForm.numberOfPersons}
                    onChange={(e) => setEditForm({ ...editForm, numberOfPersons: e.target.value })}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">
                    Status <span className="text-error-600">*</span>
                  </label>
                  <select
                    required
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm({ ...editForm, status: e.target.value as '' | EnquiryStatus })
                    }
                    className="t2-input"
                  >
                    <option value="">Select status</option>
                    {ENQUIRY_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {ENQUIRY_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="t2-label">Enquiry source</label>
                  <select
                    value={editForm.enquirySource}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        enquirySource: e.target.value as '' | CustomerSource,
                      })
                    }
                    className="t2-input"
                  >
                    <option value="">Select source</option>
                    {(Object.keys(CUSTOMER_SOURCE_LABELS) as CustomerSource[]).map((k) => (
                      <option key={k} value={k}>
                        {CUSTOMER_SOURCE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="t2-label">Notes / Description</label>
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={editForm.notes}
                    onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                    className="t2-input"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="t2-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingEdit} className="t2-btn-primary">
                  {savingEdit ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Save changes
                </button>
              </div>
            </form>
          </Modal>

          {/* Delete Confirm Modal (Owner / Manager only) */}
          <Modal
            open={deleteOpen}
            onClose={() => !deleting && setDeleteOpen(false)}
            title="Confirm delete"
          >
            <div className="space-y-4">
              <p className="text-sm text-neutral-700">
                Are you sure you want to permanently delete enquiry{' '}
                <span className="font-semibold text-neutral-900">{enquiry.enquiryCode}</span>?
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
                  onClick={() => void handleDelete()}
                  className="t2-btn-danger"
                >
                  {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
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
