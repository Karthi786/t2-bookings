'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Save, UserPlus, Loader2, AlertTriangle, Minus, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { Spinner } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { apiRequest, ApiError } from '@/lib/api';
import { formatDate, formatINR, parseIsoDate } from '@/lib/format';
import {
  PRICING_UNIT_LABELS,
  type EnquiryDuplicateMatches,
  type EnquiryRecord,
  type PaymentMethod,
  type PricingUnit,
  type TravelPackage,
} from '@/lib/types';

function paxWeightForUnit(unit: PricingUnit, totalPax: number): number {
  if (unit === 'per_couple') return 2;
  if (unit === 'per_vehicle') return Math.min(Math.max(1, totalPax), 4);
  if (unit === 'fixed_group') return Math.max(1, totalPax);
  return 1;
}

function paxHintForUnit(unit: PricingUnit, totalPax: number): string {
  if (unit === 'per_couple') return '2 persons / unit';
  if (unit === 'per_vehicle') {
    const maxV = Math.max(1, Math.floor(Math.max(1, totalPax) / 4));
    return `Vehicle (max ${maxV} for ${totalPax} pax)`;
  }
  if (unit === 'fixed_group') return `Whole group (${totalPax} pax)`;
  return '1 person / unit';
}

const DAY_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function datePillParts(iso: string) {
  const d = parseIsoDate(iso);
  if (!d) return { dayName: '', dayNum: iso, month: '' };
  return {
    dayName: DAY_SHORT[d.getDay()] ?? '',
    dayNum: String(d.getDate()).padStart(2, '0'),
    month: MONTH_SHORT[d.getMonth()] ?? '',
  };
}

function NewCustomerFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const existingCustomerIdParam = searchParams.get('customerId');
  const enquiryIdParam = searchParams.get('enquiryId');
  const { showToast } = useToast();

  const [packages, setPackages] = useState<TravelPackage[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [convertingEnquiry, setConvertingEnquiry] = useState<EnquiryRecord | null>(null);
  const [linkedCustomerId, setLinkedCustomerId] = useState<string | null>(existingCustomerIdParam);
  const [matchedCustomers, setMatchedCustomers] = useState<EnquiryDuplicateMatches['customers']>([]);
  const existingCustomerId = linkedCustomerId;

  // Customer details (Customer type removed as requested)
  const [fullName, setFullName] = useState('');
  const [numberOfPersons, setNumberOfPersons] = useState('1');
  const [contactNumber, setContactNumber] = useState('');
  const [email, setEmail] = useState('');
  const [description, setDescription] = useState('');

  // Package selection + multi-category quantities (e.g. Solo x2, Couple x1, SUV x1)
  const [packageId, setPackageId] = useState('');
  const [categoryQuantities, setCategoryQuantities] = useState<Record<string, number>>({});
  const [departureId, setDepartureId] = useState('');

  // Pricing & Advance
  const [discountAmount, setDiscountAmount] = useState('0');
  const [finalAgreedAmount, setFinalAgreedAmount] = useState('');
  const [finalManuallyEdited, setFinalManuallyEdited] = useState(false);
  const [priceOverrideReason, setPriceOverrideReason] = useState('');

  const [advanceAmount, setAdvanceAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [transactionReference, setTransactionReference] = useState('');

  useEffect(() => {
    const loadInitial = async () => {
      try {
        const pkgRes = await apiRequest<{ packages: TravelPackage[] }>('/api/packages');
        const activePkgs = pkgRes.packages.filter((p) => p.status !== 'inactive');
        setPackages(activePkgs);

        if (enquiryIdParam) {
          try {
            const enqRes = await apiRequest<{
              enquiry: EnquiryRecord;
              duplicates: EnquiryDuplicateMatches;
            }>(`/api/enquiries/${encodeURIComponent(enquiryIdParam)}`);
            const enq = enqRes.enquiry;
            setConvertingEnquiry(enq);
            setFullName(enq.fullName || '');
            setContactNumber(enq.mobileNumber || '');
            setNumberOfPersons(enq.numberOfPersons ? String(enq.numberOfPersons) : '1');
            setDescription(enq.notes || '');
            if (enq.interestedPackageId && activePkgs.some((p) => p.id === enq.interestedPackageId)) {
              setPackageId(enq.interestedPackageId);
              const matchedPkg = activePkgs.find((p) => p.id === enq.interestedPackageId);
              if (matchedPkg) {
                if (
                  enq.interestedDepartureId &&
                  matchedPkg.departures.some((d) => d.id === enq.interestedDepartureId && d.isActive)
                ) {
                  setDepartureId(enq.interestedDepartureId);
                } else if (enq.expectedTravelDate) {
                  const matchingDep =
                    matchedPkg.departures.find(
                      (d) =>
                        d.isActive &&
                        d.startDate <= enq.expectedTravelDate! &&
                        d.endDate >= enq.expectedTravelDate!
                    ) ??
                    matchedPkg.departures.find(
                      (d) => d.isActive && d.startDate === enq.expectedTravelDate
                    );
                  if (matchingDep) setDepartureId(matchingDep.id);
                }
              }
            }
            if (enqRes.duplicates?.customers?.length) {
              setMatchedCustomers(enqRes.duplicates.customers);
            }
          } catch (err) {
            showToast(
              'error',
              err instanceof ApiError ? err.message : 'Unable to load enquiry for conversion.'
            );
          }
        }
      } catch {
        showToast('error', 'Unable to load packages.');
      } finally {
        setLoadingOptions(false);
      }
    };
    void loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enquiryIdParam]);

  const selectedPackage = useMemo(
    () => packages.find((p) => p.id === packageId) ?? null,
    [packages, packageId]
  );

  const activeCategories = useMemo(
    () => (selectedPackage?.categories ?? []).filter((c) => c.isActive),
    [selectedPackage]
  );

  const selectedDeparture = useMemo(
    () => selectedPackage?.departures.find((d) => d.id === departureId) ?? null,
    [selectedPackage, departureId]
  );

  const lineItems = useMemo(() => {
    return activeCategories
      .map((cat) => {
        const qty = Math.max(0, Math.floor(categoryQuantities[cat.id] ?? 0));
        return {
          category: cat,
          quantity: qty,
          lineTotal: Math.round(cat.price * qty * 100) / 100,
        };
      })
      .filter((item) => item.quantity > 0);
  }, [activeCategories, categoryQuantities]);

  const paxCount = Math.max(1, Math.floor(Number(numberOfPersons) || 1));

  const allocatedPax = useMemo(
    () =>
      lineItems.reduce(
        (sum, item) => sum + item.quantity * paxWeightForUnit(item.category.pricingUnit, paxCount),
        0
      ),
    [lineItems, paxCount]
  );

  const remainingPax = paxCount - allocatedPax;
  const paxOverAllocated = allocatedPax > paxCount;

  const calculatedPackageTotal = useMemo(
    () => Math.round(lineItems.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100,
    [lineItems]
  );

  const safeDiscount = Math.max(0, Number(discountAmount) || 0);
  const calculatedNet = Math.max(0, Math.round((calculatedPackageTotal - safeDiscount) * 100) / 100);

  const effectiveFinal =
    finalManuallyEdited && finalAgreedAmount.trim() !== ''
      ? Math.max(0, Number(finalAgreedAmount) || 0)
      : calculatedNet;

  const effectiveAdvance = Math.max(0, Number(advanceAmount) || 0);
  const computedBalance = Math.max(0, Math.round((effectiveFinal - effectiveAdvance) * 100) / 100);
  const priceOverridden = finalManuallyEdited && effectiveFinal !== calculatedNet;

  const handlePackageChange = (nextPkgId: string) => {
    setPackageId(nextPkgId);
    setCategoryQuantities({});
    setDepartureId('');
    setFinalManuallyEdited(false);
    setFinalAgreedAmount('');
  };

  const setCategoryQty = (catId: string, rawQty: number) => {
    const cat = activeCategories.find((c) => c.id === catId);
    if (!cat) return;
    const desired = Math.max(0, Math.min(500, Math.floor(rawQty) || 0));
    const weight = paxWeightForUnit(cat.pricingUnit, paxCount);

    setCategoryQuantities((prev) => {
      const otherPax = activeCategories.reduce((sum, c) => {
        if (c.id === catId) return sum;
        const q = Math.max(0, Math.floor(prev[c.id] ?? 0));
        return sum + q * paxWeightForUnit(c.pricingUnit, paxCount);
      }, 0);
      const maxAllowedForThis = Math.max(0, Math.floor((paxCount - otherPax) / weight));
      const clamped = Math.min(desired, maxAllowedForThis);
      if (desired > maxAllowedForThis) {
        showToast(
          'warning',
          `Cannot exceed total pax (${paxCount}). ${cat.name} counts as ${weight} pax per unit.`
        );
      }
      const next = { ...prev };
      if (clamped === 0) delete next[catId];
      else next[catId] = clamped;
      return next;
    });
    setFinalManuallyEdited(false);
  };

  const resetForm = () => {
    setFullName('');
    setNumberOfPersons('1');
    setContactNumber('');
    setEmail('');
    setDescription('');
    setPackageId('');
    setCategoryQuantities({});
    setDepartureId('');
    setDiscountAmount('0');
    setFinalAgreedAmount('');
    setFinalManuallyEdited(false);
    setPriceOverrideReason('');
    setAdvanceAmount('');
    setTransactionReference('');
  };

  const submitForm = async (mode: 'save' | 'draft' | 'add_another') => {
    if (paxOverAllocated) {
      showToast(
        'error',
        `Selected categories cover ${allocatedPax} pax, which exceeds total pax (${paxCount}).`
      );
      return;
    }
    if (effectiveFinal > 0 && effectiveAdvance > effectiveFinal) {
      showToast('error', 'Advance amount cannot exceed the final agreed amount.');
      return;
    }

    const categoryItems = lineItems.map((item) => ({
      categoryId: item.category.id,
      quantity: item.quantity,
    }));

    setSubmitting(true);
    try {
      const payload = {
        existingCustomerId: existingCustomerId || null,
        enquiryId: convertingEnquiry?.id ?? null,
        customer: existingCustomerId
          ? {}
          : {
              fullName: fullName.trim() || null,
              primaryMobile: contactNumber.trim() || null,
              whatsappNumber: contactNumber.trim() || null,
              email: email.trim() || null,
              alternateMobile: null,
              customerType: null,
              description: description.trim(),
              internalNotes: '',
              specialRequirements: '',
              customerSource: convertingEnquiry?.enquirySource ?? null,
              paymentQrShared: null,
            },
        booking: {
          packageId: packageId || null,
          categoryId: categoryItems[0]?.categoryId ?? null,
          categoryItems: categoryItems.length > 0 ? categoryItems : undefined,
          departureId: departureId || null,
          customerType: null,
          numberOfPersons: numberOfPersons.trim() ? paxCount : 1,
          packageAmount: calculatedPackageTotal,
          discountAmount: safeDiscount,
          finalAgreedAmount: effectiveFinal,
          priceOverrideReason: priceOverridden ? priceOverrideReason.trim() || null : null,
          bookingStatus: mode === 'draft' ? 'draft' : 'confirmed',
          programStatus: 'upcoming',
          assignedEmployeeId: null,
          bookingNotes: description.trim(),
          internalNotes: '',
          specialRequirements: '',
          customerSource: convertingEnquiry?.enquirySource ?? null,
          paymentQrShared: null,
        },
        initialPayment:
          advanceAmount.trim() && Number(advanceAmount) > 0
            ? {
                amount: Number(advanceAmount),
                paymentDate,
                paymentMethod,
                transactionReference: transactionReference.trim(),
                notes: '',
              }
            : null,
      };

      const res = await apiRequest<{
        customer: { id: string; customerCode: string };
        booking: { id: string; bookingCode: string };
        warnings: string[];
      }>('/api/customers/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (res.warnings?.length) {
        showToast('warning', res.warnings[0]!);
      }
      showToast(
        'success',
        `Saved ${res.customer.customerCode} / ${res.booking.bookingCode}`
      );

      if (mode === 'add_another') {
        resetForm();
      } else {
        router.push(`/bookings/${res.booking.id}`);
      }
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to save record.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      {loadingOptions ? (
        <div className="t2-card">
          <Spinner label="Loading packages..." />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Link
              href={
                convertingEnquiry
                  ? `/enquiries/${convertingEnquiry.id}`
                  : existingCustomerId
                    ? `/customers/${existingCustomerId}`
                    : '/customers'
              }
              className="t2-btn-ghost p-1.5"
              aria-label="Back"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="t2-page-title">
                {convertingEnquiry
                  ? `Convert enquiry ${convertingEnquiry.enquiryCode}`
                  : existingCustomerId
                    ? 'Add new booking'
                    : 'New customer'}
              </h1>
              <p className="text-sm text-neutral-500 mt-0.5">
                {convertingEnquiry
                  ? 'Review prefilled details, select category and departure, and save to mark the enquiry as Converted.'
                  : 'Enter primary contact details, total pax, and select quantities per category.'}
              </p>
            </div>
          </div>

          {convertingEnquiry && matchedCustomers.length > 0 && !existingCustomerIdParam ? (
            <div className="rounded-lg border border-warning-500/50 bg-warning-50 px-4 py-3 text-sm space-y-2">
              <div className="flex items-center gap-2 font-medium text-warning-700">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Existing customer profile(s) match this mobile number. Link to avoid creating a duplicate:
                </span>
              </div>
              <div className="space-y-1.5 pl-6">
                {matchedCustomers.map((mc) => {
                  const selected = linkedCustomerId === mc.id;
                  return (
                    <div
                      key={mc.id}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span>
                        <strong>{mc.customerCode}</strong> — {mc.fullName || 'Unnamed'} ({mc.primaryMobile})
                      </span>
                      <button
                        type="button"
                        onClick={() => setLinkedCustomerId(selected ? null : mc.id)}
                        className={`rounded-md px-2.5 py-1 font-medium border transition-colors ${
                          selected
                            ? 'bg-success-600 border-success-600 text-white'
                            : 'bg-white border-neutral-300 text-neutral-800 hover:bg-neutral-50'
                        }`}
                      >
                        {selected ? 'Linked (click to undo)' : 'Use existing customer'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-start">
            {/* Main Left Form */}
            <div className="xl:col-span-8 space-y-4">
              {/* Customer Details (No Customer type!) */}
              <section className="t2-card p-5 space-y-4">
                <h2 className="t2-section-title border-b border-neutral-100 pb-2">
                  Customer details
                </h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {!existingCustomerId ? (
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className="t2-label">Name of customer</label>
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Primary contact name"
                        className="t2-input h-9"
                      />
                    </div>
                  ) : null}

                  <div>
                    <label className="t2-label">Total no. of pax</label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={numberOfPersons}
                      onChange={(e) => setNumberOfPersons(e.target.value)}
                      className="t2-input h-9 tabular-nums font-medium"
                    />
                  </div>

                  {!existingCustomerId ? (
                    <>
                      <div className="sm:col-span-1 lg:col-span-2">
                        <label className="t2-label">Contact number</label>
                        <input
                          type="tel"
                          value={contactNumber}
                          onChange={(e) => setContactNumber(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="t2-input h-9"
                        />
                      </div>

                      <div className="sm:col-span-1 lg:col-span-2">
                        <label className="t2-label">Email (optional)</label>
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="name@example.com"
                          className="t2-input h-9"
                        />
                      </div>
                    </>
                  ) : null}
                </div>
              </section>

              {/* Package Selection + Multi-Category Quantities (Solo x2, Couple x1, SUV x1) */}
              <section className="t2-card p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
                  <h2 className="t2-section-title">Package selection</h2>
                  {selectedPackage ? (
                    <span className="text-xs font-medium text-neutral-500">
                      {selectedPackage.destination} · {selectedPackage.durationDays ?? 0}D /{' '}
                      {selectedPackage.durationNights ?? 0}N
                    </span>
                  ) : null}
                </div>

                <div>
                  <label className="t2-label">Select package</label>
                  <select
                    value={packageId}
                    onChange={(e) => handlePackageChange(e.target.value)}
                    className="t2-input h-9 py-0"
                  >
                    <option value="">Choose a package</option>
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {p.destination || 'No destination'}
                        {p.status === 'draft' ? ' (Draft)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Multi-Category Quantity Matrix */}
                {selectedPackage ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="t2-label mb-0">
                        Categories &amp; count
                      </label>
                      <div className="flex items-center gap-3">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${
                            paxOverAllocated
                              ? 'bg-error-50 text-error-700'
                              : remainingPax === 0 && allocatedPax > 0
                                ? 'bg-success-50 text-success-700'
                                : 'bg-neutral-100 text-neutral-700'
                          }`}
                        >
                          Allocated: {allocatedPax} / {paxCount} pax
                        </span>
                        {lineItems.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setCategoryQuantities({})}
                            className="text-xs font-medium text-neutral-500 hover:text-primary-600"
                          >
                            Clear all
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {paxOverAllocated ? (
                      <p className="text-xs text-error-700 bg-error-50 border border-error-500/30 rounded-md px-3 py-1.5">
                        Total pax was reduced below your selected categories ({allocatedPax} pax). Reduce quantities or increase total pax.
                      </p>
                    ) : null}

                    {activeCategories.length === 0 ? (
                      <p className="text-sm text-neutral-500">No active categories for this package.</p>
                    ) : (
                      <div className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 overflow-hidden bg-white">
                        {activeCategories.map((c) => {
                          const qty = categoryQuantities[c.id] ?? 0;
                          const weight = paxWeightForUnit(c.pricingUnit, paxCount);
                          const canAddMore = allocatedPax + weight <= paxCount;
                          const lineTotal = Math.round(c.price * qty * 100) / 100;
                          return (
                            <div
                              key={c.id}
                              className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors ${
                                qty > 0 ? 'bg-primary-50/40' : 'hover:bg-[#f8f9fb]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-neutral-900">{c.name}</span>
                                  <span className="text-xs text-neutral-500">
                                    {PRICING_UNIT_LABELS[c.pricingUnit]} · {paxHintForUnit(c.pricingUnit, paxCount)}
                                  </span>
                                </div>
                                <p className="text-xs text-neutral-600 tabular-nums mt-0.5">
                                  {formatINR(c.price)} each
                                  {c.description ? ` · ${c.description}` : ''}
                                </p>
                              </div>

                              <div className="flex items-center gap-4 shrink-0">
                                <div className="inline-flex items-center rounded-md border border-neutral-300 bg-white overflow-hidden">
                                  <button
                                    type="button"
                                    onClick={() => setCategoryQty(c.id, qty - 1)}
                                    disabled={qty === 0}
                                    aria-label={`Decrease ${c.name} count`}
                                    className="h-8 w-8 inline-flex items-center justify-center text-neutral-600 hover:bg-neutral-100 disabled:opacity-30"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <input
                                    type="number"
                                    min={0}
                                    max={paxCount}
                                    aria-label={`${c.name} quantity`}
                                    value={qty}
                                    onChange={(e) => setCategoryQty(c.id, Number(e.target.value))}
                                    className="h-8 w-12 text-center text-sm font-bold tabular-nums text-neutral-900 border-x border-neutral-200 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setCategoryQty(c.id, qty + 1)}
                                    disabled={!canAddMore}
                                    title={
                                      canAddMore
                                        ? `Add 1 ${c.name} (${weight} pax)`
                                        : `Remaining pax (${Math.max(0, remainingPax)}) is less than ${weight}`
                                    }
                                    aria-label={`Increase ${c.name} count`}
                                    className="h-8 w-8 inline-flex items-center justify-center text-neutral-600 hover:bg-neutral-100 disabled:opacity-30 disabled:cursor-not-allowed"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>

                                <div className="w-24 text-right text-sm font-bold tabular-nums text-neutral-900">
                                  {qty > 0 ? formatINR(lineTotal) : '—'}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : null}

                {/* Available Departure Date Pills */}
                {selectedPackage ? (
                  <div>
                    <label className="t2-label">Available departure</label>
                    {selectedPackage.departures.length === 0 ? (
                      <p className="text-sm text-neutral-500">
                        No departures scheduled for this package yet.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {selectedPackage.departures.map((d) => {
                          const selected = departureId === d.id;
                          const disabled = d.status === 'closed';
                          const p = datePillParts(d.startDate);
                          return (
                            <button
                              key={d.id}
                              type="button"
                              disabled={disabled}
                              onClick={() => setDepartureId(selected ? '' : d.id)}
                              className={`flex flex-col items-center justify-center rounded-lg border px-3 py-2 min-w-[78px] transition-colors ${
                                disabled
                                  ? 'border-neutral-200 bg-neutral-100 text-neutral-400 cursor-not-allowed opacity-60'
                                  : selected
                                    ? 'border-primary-500 bg-primary-500 text-white shadow-sm'
                                    : 'border-neutral-200 bg-white text-neutral-800 hover:border-primary-400'
                              }`}
                            >
                              <span
                                className={`text-[10px] font-medium ${
                                  selected ? 'text-white/90' : 'text-neutral-500'
                                }`}
                              >
                                {p.dayName}
                              </span>
                              <span className="text-lg font-bold leading-tight tabular-nums">
                                {p.dayNum}
                              </span>
                              <span
                                className={`text-[10px] font-medium ${
                                  selected ? 'text-white/90' : 'text-neutral-500'
                                }`}
                              >
                                {p.month}
                              </span>
                              <span
                                className={`mt-1 text-[10px] leading-none capitalize ${
                                  selected
                                    ? 'text-white/90'
                                    : d.status === 'full'
                                      ? 'text-warning-700'
                                      : 'text-success-700'
                                }`}
                              >
                                {d.availableSeats !== null
                                  ? `${d.bookedSeats ?? 0}/${d.availableSeats}`
                                  : d.status}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {selectedDeparture ? (
                      <p className="mt-2 text-xs text-neutral-600">
                        Selected trip:{' '}
                        <strong className="text-neutral-900">
                          {formatDate(selectedDeparture.startDate)} – {formatDate(selectedDeparture.endDate)}
                        </strong>
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {/* Advance Payment */}
              <section className="t2-card p-5 space-y-4">
                <h2 className="t2-section-title border-b border-neutral-100 pb-2">
                  Advance payment
                </h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="t2-label">Discount (₹)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={discountAmount}
                      onChange={(e) => setDiscountAmount(e.target.value)}
                      className="t2-input h-9 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="t2-label">Advance received (₹)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={advanceAmount}
                      onChange={(e) => setAdvanceAmount(e.target.value)}
                      placeholder="0"
                      className="t2-input h-9 tabular-nums font-medium"
                    />
                  </div>
                  <div>
                    <label className="t2-label">Payment method</label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                      className="t2-input h-9 py-0"
                    >
                      <option value="upi">UPI</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="cash">Cash</option>
                      <option value="card">Card</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="t2-label">Payment date</label>
                    <input
                      type="date"
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      className="t2-input h-9"
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-4">
                    <label className="t2-label">Transaction reference (optional)</label>
                    <input
                      type="text"
                      value={transactionReference}
                      onChange={(e) => setTransactionReference(e.target.value)}
                      placeholder="UTR or reference ID"
                      className="t2-input h-9"
                    />
                  </div>
                </div>

                {priceOverridden ? (
                  <div className="rounded-md border border-warning-500/40 bg-warning-50 p-3 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-warning-700">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Custom price override will be logged in audit history.
                    </div>
                    <input
                      type="text"
                      value={priceOverrideReason}
                      onChange={(e) => setPriceOverrideReason(e.target.value)}
                      placeholder="Reason for override (optional)"
                      className="t2-input h-9 bg-white text-sm"
                    />
                  </div>
                ) : null}
              </section>

              {/* Description */}
              <section className="t2-card p-5 space-y-2">
                <label htmlFor="description" className="t2-section-title block">
                  Description
                </label>
                <textarea
                  id="description"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional notes, pickup info, or special requests"
                  className="t2-input"
                />
              </section>

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2.5 pb-6">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitForm('save')}
                  className="t2-btn-primary"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <UserPlus className="h-4 w-4" />
                  )}
                  Save customer
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitForm('draft')}
                  className="t2-btn-secondary"
                >
                  <Save className="h-4 w-4" />
                  Save as draft
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitForm('add_another')}
                  className="t2-btn-secondary"
                >
                  Save &amp; add another
                </button>
                <Link href="/customers" className="t2-btn-ghost">
                  Cancel
                </Link>
              </div>
            </div>

            {/* Right Sticky Booking Summary */}
            <aside className="xl:col-span-4 xl:sticky xl:top-16 space-y-4">
              <div className="t2-card p-5 space-y-3">
                <h2 className="text-base font-bold text-neutral-900 border-b border-neutral-100 pb-2">
                  Price summary
                </h2>

                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">Package</dt>
                    <dd className="font-medium text-neutral-900 text-right truncate">
                      {selectedPackage?.name || 'Not selected'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">Total pax</dt>
                    <dd className="font-medium tabular-nums text-neutral-900">{paxCount}</dd>
                  </div>
                </dl>

                {/* Individual Category Line Items */}
                <div className="border-t border-neutral-100 pt-2.5 space-y-1.5 text-sm">
                  {lineItems.length === 0 ? (
                    <p className="text-xs text-neutral-400">
                      Increase quantities on one or more categories to calculate the total.
                    </p>
                  ) : (
                    lineItems.map(({ category, quantity, lineTotal }) => (
                      <div key={category.id} className="flex justify-between gap-2">
                        <span className="text-neutral-700">
                          {category.name} × {quantity}
                          <span className="block text-[11px] text-neutral-400 tabular-nums">
                            {formatINR(category.price)} × {quantity}
                          </span>
                        </span>
                        <span className="font-medium tabular-nums text-neutral-900 shrink-0">
                          {formatINR(lineTotal)}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {safeDiscount > 0 ? (
                  <div className="flex justify-between text-sm border-t border-neutral-100 pt-2">
                    <span className="text-neutral-500">Discount</span>
                    <span className="font-medium tabular-nums text-success-700">
                      -{formatINR(safeDiscount)}
                    </span>
                  </div>
                ) : null}

                <div className="border-t border-neutral-200 pt-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="finalAgreed" className="text-sm font-medium text-neutral-700">
                      Final agreed (₹)
                    </label>
                    <input
                      id="finalAgreed"
                      type="number"
                      min={0}
                      step="0.01"
                      value={finalManuallyEdited ? finalAgreedAmount : String(calculatedNet)}
                      onChange={(e) => {
                        setFinalManuallyEdited(true);
                        setFinalAgreedAmount(e.target.value);
                      }}
                      className="h-9 w-32 rounded-md border border-neutral-300 px-2.5 text-right text-base font-bold tabular-nums text-neutral-900 focus:border-primary-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-neutral-500">Advance</span>
                    <span className="font-bold tabular-nums text-success-700">
                      {formatINR(effectiveAdvance)}
                    </span>
                  </div>
                  <div className="flex justify-between items-baseline border-t border-neutral-100 pt-2.5">
                    <span className="font-bold text-neutral-900">Balance due</span>
                    <span className="text-2xl font-bold tabular-nums text-primary-600">
                      {formatINR(computedBalance)}
                    </span>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}
    </AppShell>
  );
}

export default function NewCustomerPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f3f4f6]" />}>
      <NewCustomerFormInner />
    </Suspense>
  );
}
