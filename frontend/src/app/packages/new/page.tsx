'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Trash2, Save, CheckCircle2, Loader2 } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { DestinationPicker } from '@/components/DestinationPicker';
import {
  DepartureDatePicker,
  type DepartureDraft,
} from '@/components/DepartureDatePicker';
import { useToast } from '@/components/ToastProvider';
import { apiRequest, ApiError } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { type PricingUnit } from '@/lib/types';

interface CategoryDraft {
  name: string;
  pricingUnit: PricingUnit;
  price: string;
  gstPercent: string;
}

function calcTotalWithGst(baseStr: string, gstStr: string): { base: number; gstAmt: number; total: number } {
  const base = Math.max(0, Number(baseStr) || 0);
  const gstPct = Math.max(0, Math.min(100, Number(gstStr) || 0));
  const gstAmt = Math.round(base * gstPct) / 100;
  const total = Math.round((base + gstAmt) * 100) / 100;
  return { base, gstAmt, total };
}

export default function NewPackagePage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [name, setName] = useState('');
  const [destination, setDestination] = useState('Ladakh');
  const [description, setDescription] = useState('');
  const [durationDays, setDurationDays] = useState('6');
  const [durationNights, setDurationNights] = useState('5');
  const [itinerary, setItinerary] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [categories, setCategories] = useState<CategoryDraft[]>([
    { name: 'Standard', pricingUnit: 'per_person', price: '25000', gstPercent: '5' },
  ]);

  const [departures, setDepartures] = useState<DepartureDraft[]>([]);

  const addCategory = () => {
    setCategories((prev) => [
      ...prev,
      { name: '', pricingUnit: 'per_person', price: '', gstPercent: '5' },
    ]);
  };

  const updateCategory = (idx: number, patch: Partial<CategoryDraft>) => {
    setCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  const removeCategory = (idx: number) => {
    setCategories((prev) => prev.filter((_, i) => i !== idx));
  };

  const submitPackage = async (status: 'draft' | 'active') => {
    const finalDest = destination.trim();
    if (!name.trim()) {
      showToast('error', 'Package name is required.');
      return;
    }
    if (status === 'active' && !finalDest) {
      showToast('error', 'Select or create a destination before activating.');
      return;
    }

    const preparedCategories = categories
      .filter((c) => c.name.trim() !== '')
      .map((c) => {
        const { base, gstAmt, total } = calcTotalWithGst(c.price, c.gstPercent);
        const gstPct = Math.max(0, Math.min(100, Number(c.gstPercent) || 0));
        return {
          name: c.name.trim(),
          pricingUnit: c.pricingUnit,
          price: total,
          description:
            gstPct > 0 ? `Base ₹${base} + GST ${gstPct}% (₹${gstAmt})` : '',
          isActive: true,
        };
      });

    if (status === 'active' && preparedCategories.length === 0) {
      showToast('error', 'Add at least one pricing category before activating the package.');
      return;
    }

    const preparedDepartures = departures
      .filter((d) => d.startDate && d.endDate)
      .map((d) => ({
        startDate: d.startDate,
        endDate: d.endDate,
        availableSeats: d.availableSeats.trim() === '' ? null : Number(d.availableSeats),
        status: d.status,
        notes: d.notes.trim(),
        isActive: true,
      }));

    setSubmitting(true);
    try {
      const res = await apiRequest<{ package: { id: string } }>('/api/packages', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          destination: finalDest,
          description: description.trim(),
          durationDays: durationDays.trim() === '' ? null : Number(durationDays),
          durationNights: durationNights.trim() === '' ? null : Number(durationNights),
          itinerary: itinerary.trim(),
          status,
          categories: preparedCategories,
          departures: preparedDepartures,
        }),
      });
      showToast(
        'success',
        status === 'active' ? 'Package activated.' : 'Package saved as draft.'
      );
      router.push(`/packages/${res.package.id}`);
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to save package.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      <div className="space-y-5 max-w-4xl">
        <div className="flex items-center gap-3">
          <Link href="/packages" className="t2-btn-ghost p-1.5" aria-label="Back to packages">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="t2-page-title">Create package</h1>
            <p className="text-sm text-neutral-500 mt-0.5">
              Set package details, pricing categories, and departure dates.
            </p>
          </div>
        </div>

        {/* Basic Package Details */}
        <section className="t2-card p-5 space-y-4">
          <h2 className="t2-section-title border-b border-neutral-100 pb-2">
            Basic package details
          </h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="t2-label">Package name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Ladakh Adventure"
                className="t2-input"
              />
            </div>
            <div>
              <label className="t2-label">Destination *</label>
              <DestinationPicker value={destination} onChange={setDestination} required />
            </div>
            <div>
              <label className="t2-label">Duration — days</label>
              <input
                type="number"
                min={1}
                max={365}
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
                className="t2-input"
              />
            </div>
            <div>
              <label className="t2-label">Duration — nights</label>
              <input
                type="number"
                min={0}
                max={365}
                value={durationNights}
                onChange={(e) => setDurationNights(e.target.value)}
                className="t2-input"
              />
            </div>
            <div className="md:col-span-2">
              <label className="t2-label">Description (optional)</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short overview of the travel package"
                className="t2-input"
              />
            </div>
            <div className="md:col-span-2">
              <label className="t2-label">Itinerary (optional)</label>
              <textarea
                rows={3}
                value={itinerary}
                onChange={(e) => setItinerary(e.target.value)}
                placeholder="Day 1: Arrival... Day 2: Local sightseeing..."
                className="t2-input"
              />
            </div>
          </div>
        </section>

        {/* Package Categories & Pricing (Category Description removed) */}
        <section className="t2-card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
            <div>
              <h2 className="t2-section-title">Categories &amp; pricing</h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Add categories like Bike, SUV, or Premium SUV with independent pricing.
              </p>
            </div>
            <button type="button" onClick={addCategory} className="t2-btn-secondary text-sm">
              <Plus className="h-3.5 w-3.5" />
              Add category
            </button>
          </div>

          <div className="space-y-2.5">
            {categories.map((cat, idx) => {
              const { gstAmt, total } = calcTotalWithGst(cat.price, cat.gstPercent);
              return (
                <div
                  key={idx}
                  className="rounded-lg border border-neutral-200 bg-[#f8f9fb] p-3"
                >
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-start">
                    <div className="md:col-span-3">
                      <label className="t2-label">Category name *</label>
                      <input
                        type="text"
                        value={cat.name}
                        onChange={(e) => updateCategory(idx, { name: e.target.value })}
                        placeholder="e.g. Solo, Couple, SUV"
                        className="t2-input h-9"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="t2-label">Unit</label>
                      <select
                        value={cat.pricingUnit}
                        onChange={(e) =>
                          updateCategory(idx, { pricingUnit: e.target.value as PricingUnit })
                        }
                        className="t2-input h-9 py-0"
                      >
                        <option value="per_person">Per person</option>
                        <option value="per_couple">Per couple</option>
                        <option value="per_vehicle">Per vehicle</option>
                        <option value="fixed_group">Fixed group</option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="t2-label">Base price (₹)</label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={cat.price}
                        onChange={(e) => updateCategory(idx, { price: e.target.value })}
                        placeholder="10000"
                        className="t2-input h-9 tabular-nums"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="t2-label">GST (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        value={cat.gstPercent}
                        onChange={(e) => updateCategory(idx, { gstPercent: e.target.value })}
                        placeholder="5"
                        className="t2-input h-9 tabular-nums"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="t2-label">Total price (₹)</label>
                      <div className="h-9 flex items-center rounded-md border border-neutral-200 bg-white px-3 text-base font-bold tabular-nums text-neutral-900">
                        {formatINR(total)}
                      </div>
                      {gstAmt > 0 ? (
                        <p className="mt-1 text-[11px] text-neutral-500 tabular-nums">
                          incl. {formatINR(gstAmt)} GST
                        </p>
                      ) : null}
                    </div>
                    <div className="md:col-span-1 flex md:justify-end">
                      <div className="flex flex-col">
                        <span className="t2-label opacity-0 select-none hidden md:block" aria-hidden="true">
                          Del
                        </span>
                        <button
                          type="button"
                          onClick={() => removeCategory(idx)}
                          disabled={categories.length === 1}
                          className="h-9 w-9 inline-flex items-center justify-center rounded-md border border-transparent text-neutral-400 hover:bg-error-50 hover:text-error-600 disabled:opacity-30"
                          aria-label="Remove category"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Available Travel Dates — BookMyShow-style selector */}
        <section className="t2-card p-5 space-y-4">
          <div className="border-b border-neutral-100 pb-2">
            <h2 className="t2-section-title">Available travel dates</h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Select multiple departure start dates. Each end date is auto-filled using your trip duration ({Number(durationDays) || 1} days).
            </p>
          </div>

          <DepartureDatePicker
            durationDays={Number(durationDays) || 1}
            departures={departures}
            onChange={setDepartures}
          />
        </section>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2.5 pb-6">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitPackage('active')}
            className="t2-btn-primary"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            Create &amp; activate package
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitPackage('draft')}
            className="t2-btn-secondary"
          >
            <Save className="h-4 w-4" />
            Save as draft
          </button>
          <Link href="/packages" className="t2-btn-ghost">
            Cancel
          </Link>
        </div>
      </div>
    </AppShell>
  );
}
