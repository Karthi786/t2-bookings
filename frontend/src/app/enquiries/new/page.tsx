'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Loader2, Save } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { DestinationPicker } from '@/components/DestinationPicker';
import { StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { apiRequest, ApiError } from '@/lib/api';
import { formatDateRange } from '@/lib/format';
import {
  CUSTOMER_SOURCE_LABELS,
  ENQUIRY_STATUSES,
  ENQUIRY_STATUS_LABELS,
  type CustomerSource,
  type EnquiryDuplicateMatches,
  type EnquiryRecord,
  type EnquiryStatus,
  type TravelPackage,
} from '@/lib/types';

export default function NewEnquiryPage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [packages, setPackages] = useState<TravelPackage[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [interestedDestination, setInterestedDestination] = useState('');
  const [interestedPackageId, setInterestedPackageId] = useState('');
  const [interestedDepartureId, setInterestedDepartureId] = useState('');
  const [numberOfPersons, setNumberOfPersons] = useState('');
  const [enquirySource, setEnquirySource] = useState<'' | CustomerSource>('whatsapp');
  const [status, setStatus] = useState<'' | EnquiryStatus>('');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [notes, setNotes] = useState('');

  const [duplicates, setDuplicates] = useState<EnquiryDuplicateMatches>({
    enquiries: [],
    customers: [],
  });
  const [checkingDup, setCheckingDup] = useState(false);

  useEffect(() => {
    apiRequest<{ packages: TravelPackage[] }>('/api/packages')
      .then((res) => setPackages(res.packages.filter((p) => p.status !== 'inactive')))
      .catch(() => showToast('error', 'Unable to load packages.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced live duplicate mobile detection
  useEffect(() => {
    const digits = mobileNumber.replace(/\D/g, '');
    if (digits.length < 7) {
      setDuplicates({ enquiries: [], customers: [] });
      return;
    }

    const timer = window.setTimeout(() => {
      setCheckingDup(true);
      apiRequest<EnquiryDuplicateMatches>(
        `/api/enquiries/check-duplicate?mobile=${encodeURIComponent(mobileNumber.trim())}`
      )
        .then((res) => setDuplicates(res))
        .catch(() => {
          // Non-blocking lookup
        })
        .finally(() => setCheckingDup(false));
    }, 350);

    return () => window.clearTimeout(timer);
  }, [mobileNumber]);

  const filteredPackages = useMemo(() => {
    if (!interestedDestination) return packages;
    const match = packages.filter(
      (p) => p.destination.toLowerCase() === interestedDestination.toLowerCase()
    );
    return match.length > 0 ? match : packages;
  }, [packages, interestedDestination]);

  const selectedPackage = useMemo(
    () => packages.find((p) => p.id === interestedPackageId) ?? null,
    [packages, interestedPackageId]
  );

  const availableBatches = useMemo(
    () => (selectedPackage?.departures ?? []).filter((d) => d.isActive),
    [selectedPackage]
  );

  const handlePackageChange = (nextPkgId: string) => {
    setInterestedPackageId(nextPkgId);
    setInterestedDepartureId('');
    const pkg = packages.find((p) => p.id === nextPkgId);
    if (pkg && pkg.destination && !interestedDestination) {
      setInterestedDestination(pkg.destination);
    }
  };

  const hasDuplicates = duplicates.enquiries.length > 0 || duplicates.customers.length > 0;

  const handleSubmit = async (e: React.FormEvent, addAnother = false) => {
    e.preventDefault();
    if (!status || !ENQUIRY_STATUSES.includes(status)) {
      setStatusError('Please select an enquiry status before saving.');
      showToast('error', 'Please select an enquiry status.');
      return;
    }
    setStatusError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        enquiry: EnquiryRecord;
        duplicates: EnquiryDuplicateMatches;
      }>('/api/enquiries', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim() || null,
          mobileNumber: mobileNumber.trim() || null,
          interestedDestination: interestedDestination.trim() || null,
          interestedPackageId: interestedPackageId || null,
          interestedDepartureId: interestedPackageId && interestedDepartureId ? interestedDepartureId : null,
          numberOfPersons: numberOfPersons.trim() ? Number(numberOfPersons) : null,
          enquirySource: enquirySource || null,
          nextFollowUpDate: nextFollowUpDate || null,
          notes: notes.trim(),
          status,
        }),
      });

      const dupTotal =
        (res.duplicates?.enquiries.length ?? 0) + (res.duplicates?.customers.length ?? 0);
      if (dupTotal > 0) {
        showToast(
          'warning',
          `Saved ${res.enquiry.enquiryCode}. Note: ${dupTotal} existing record(s) match this mobile.`
        );
      } else {
        showToast('success', `Enquiry ${res.enquiry.enquiryCode} saved.`);
      }

      if (addAnother) {
        setFullName('');
        setMobileNumber('');
        setInterestedDestination('');
        setInterestedPackageId('');
        setInterestedDepartureId('');
        setNumberOfPersons('');
        setStatus('');
        setStatusError(null);
        setNextFollowUpDate('');
        setNotes('');
        setDuplicates({ enquiries: [], customers: [] });
      } else {
        router.push(`/enquiries/${res.enquiry.id}`);
      }
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to save enquiry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      <div className="max-w-3xl space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/enquiries" className="t2-btn-ghost">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="t2-page-title">New enquiry</h1>
            <p className="text-sm text-neutral-500 mt-0.5">
              Record customer interest, select a package batch, and schedule follow-up.
            </p>
          </div>
        </div>

        {/* Live Duplicate Detection Alert */}
        {hasDuplicates ? (
          <div className="rounded-lg border border-warning-500/50 bg-warning-50 px-4 py-3 space-y-2 text-sm">
            <div className="flex items-center gap-2 font-medium text-warning-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Existing record(s) found for this mobile number</span>
            </div>
            {duplicates.customers.length > 0 ? (
              <div className="space-y-1 pl-6">
                <p className="text-xs font-medium text-neutral-700">Customers</p>
                {duplicates.customers.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 text-xs">
                    <span>
                      <strong>{c.customerCode}</strong> — {c.fullName || 'Unnamed'} ({c.primaryMobile})
                    </span>
                    <Link
                      href={`/customers/${c.id}`}
                      className="text-primary-600 font-medium hover:underline"
                    >
                      View profile
                    </Link>
                  </div>
                ))}
              </div>
            ) : null}
            {duplicates.enquiries.length > 0 ? (
              <div className="space-y-1 pl-6">
                <p className="text-xs font-medium text-neutral-700">Enquiries</p>
                {duplicates.enquiries.map((e) => (
                  <div
                    key={`${e.enquiryCode}-${e.createdAt}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 flex-wrap">
                      <strong>{e.enquiryCode}</strong> — {e.fullName || 'Unnamed'} ({e.assignedEmployeeName})
                      <StatusBadge status={e.status} />
                    </span>
                    {e.canOpen && e.id ? (
                      <Link
                        href={`/enquiries/${e.id}`}
                        className="text-primary-600 font-medium hover:underline"
                      >
                        Open
                      </Link>
                    ) : (
                      <span className="text-neutral-500">Assigned to colleague</span>
                    )}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e, false)} className="t2-card p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="enq-name" className="t2-label">
                Customer name
              </label>
              <input
                id="enq-name"
                type="text"
                maxLength={180}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Arun Kumar"
                className="t2-input"
              />
            </div>

            <div>
              <label htmlFor="enq-mobile" className="t2-label">
                Mobile / WhatsApp number
              </label>
              <input
                id="enq-mobile"
                type="tel"
                maxLength={32}
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="e.g. 9876543210"
                className="t2-input"
              />
              {checkingDup ? (
                <p className="mt-1 text-xs text-neutral-400">Checking for duplicates...</p>
              ) : null}
            </div>

            <div>
              <label className="t2-label">Interested destination</label>
              <DestinationPicker
                value={interestedDestination}
                onChange={setInterestedDestination}
              />
            </div>

            <div>
              <label htmlFor="enq-package" className="t2-label">
                Interested package
              </label>
              <select
                id="enq-package"
                value={interestedPackageId}
                onChange={(e) => handlePackageChange(e.target.value)}
                className="t2-input"
              >
                <option value="">Select package</option>
                {filteredPackages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.destination || 'No destination'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="enq-batch" className="t2-label">
                Expected travel date (Batch)
              </label>
              <select
                id="enq-batch"
                disabled={!interestedPackageId || availableBatches.length === 0}
                value={interestedDepartureId}
                onChange={(e) => setInterestedDepartureId(e.target.value)}
                className="t2-input"
              >
                <option value="">
                  {!interestedPackageId
                    ? 'Select a package first'
                    : availableBatches.length === 0
                      ? 'No available batches for this package'
                      : 'Select available batch'}
                </option>
                {availableBatches.map((d) => (
                  <option key={d.id} value={d.id}>
                    {formatDateRange(d.startDate, d.endDate)}
                    {d.status !== 'available' ? ` (${d.status})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="enq-pax" className="t2-label">
                Number of persons
              </label>
              <input
                id="enq-pax"
                type="number"
                min={1}
                max={500}
                value={numberOfPersons}
                onChange={(e) => setNumberOfPersons(e.target.value)}
                placeholder="e.g. 2"
                className="t2-input"
              />
            </div>

            <div>
              <label htmlFor="enq-status" className="t2-label">
                Status <span className="text-error-600">*</span>
              </label>
              <select
                id="enq-status"
                required
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as '' | EnquiryStatus);
                  if (e.target.value) setStatusError(null);
                }}
                aria-invalid={Boolean(statusError)}
                className={`t2-input ${statusError ? 'border-error-500 focus:border-error-500' : ''}`}
              >
                <option value="">Select status</option>
                {ENQUIRY_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {ENQUIRY_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
              {statusError ? (
                <p className="mt-1 text-xs text-error-600">{statusError}</p>
              ) : null}
            </div>

            <div>
              <label htmlFor="enq-source" className="t2-label">
                Enquiry source
              </label>
              <select
                id="enq-source"
                value={enquirySource}
                onChange={(e) => setEnquirySource(e.target.value as '' | CustomerSource)}
                className="t2-input"
              >
                <option value="">Select source</option>
                {(Object.keys(CUSTOMER_SOURCE_LABELS) as CustomerSource[]).map((key) => (
                  <option key={key} value={key}>
                    {CUSTOMER_SOURCE_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="enq-followup" className="t2-label">
                Next follow-up date
              </label>
              <input
                id="enq-followup"
                type="date"
                value={nextFollowUpDate}
                onChange={(e) => setNextFollowUpDate(e.target.value)}
                className="t2-input"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="enq-notes" className="t2-label">
                Notes / Description (optional)
              </label>
              <textarea
                id="enq-notes"
                rows={3}
                maxLength={4000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Customer preferences, budget notes, bike/SUV request..."
                className="t2-input"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-neutral-100">
            <Link href="/enquiries" className="t2-btn-secondary">
              Cancel
            </Link>
            <button
              type="button"
              disabled={submitting}
              onClick={(e) => void handleSubmit(e, true)}
              className="t2-btn-secondary"
            >
              Save &amp; add another
            </button>
            <button type="submit" disabled={submitting} className="t2-btn-primary">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save enquiry
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
