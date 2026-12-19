'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  Plus,
  Receipt,
  Download,
  Printer,
  MessageCircle,
  Copy,
  CheckCircle2,
  Ban,
  Loader2,
  ExternalLink,
  FileDown,
  Eye,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { Modal, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import { useAuth } from '@/components/AuthProvider';
import { apiRequest, downloadAuthorizedFile, ApiError } from '@/lib/api';
import { formatDate, formatDateRange, formatINR, isSafeWhatsAppUrl } from '@/lib/format';
import {
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  type PaymentRecord,
  type PaymentType,
  type ReceiptRecord,
} from '@/lib/types';

interface BookingDetail {
  id: string;
  bookingCode: string;
  customerId: string;
  customer: {
    id: string;
    customerCode: string;
    fullName: string;
    primaryMobile: string;
    whatsappNumber: string;
    email: string;
  } | null;
  packageName: string;
  destination: string;
  categoryName: string;
  listPrice: number | null;
  travelStart: string | null;
  travelEnd: string | null;
  durationDays: number | null;
  durationNights: number | null;
  customerType: string | null;
  numberOfPersons: number | null;
  packageAmount: number;
  discountAmount: number;
  finalAgreedAmount: number;
  priceOverridden: boolean;
  priceOverrideReason: string | null;
  bookingDate: string;
  bookingStatus: string;
  programStatus: string;
  attendance: 'present' | 'absent' | 'upcoming';
  attendanceManual: boolean;
  assignedEmployeeName: string;
  bookingNotes: string;
  internalNotes: string;
  specialRequirements: string;
  paymentSummary: {
    totalReceived: number;
    totalRefunded: number;
    netReceived: number;
    outstandingBalance: number;
    paymentCount: number;
    paymentStatus: string;
  };
  payments: PaymentRecord[];
  receipts: ReceiptRecord[];
}

interface WhatsAppTemplate {
  messageType: 'booking_confirmation' | 'payment_confirmation' | 'full_payment_confirmation';
  paymentId?: string;
  messageBody: string;
  whatsappUrl: string | null;
  idempotencyKey: string;
  alreadySent: boolean;
  lastSentAt?: string | null;
}

export default function BookingDetailPage() {
  const params = useParams<{ id: string }>();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [booking, setBooking] = useState<BookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'payments' | 'whatsapp' | 'receipts'>('payments');
  const [attendanceSaving, setAttendanceSaving] = useState(false);

  // Add Payment Modal
  const [payOpen, setPayOpen] = useState(false);
  const [payType, setPayType] = useState<PaymentType>('installment');
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payMethod, setPayMethod] = useState<PaymentMethod>('upi');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [allowOverride, setAllowOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [invoiceBusy, setInvoiceBusy] = useState(false);

  // Void Payment Modal
  const [voidTarget, setVoidTarget] = useState<PaymentRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');

  // WhatsApp templates (horizontal doc strip + click-to-view preview)
  const [waPhone, setWaPhone] = useState('');
  const [waTemplates, setWaTemplates] = useState<{
    bookingConfirmation: WhatsAppTemplate | null;
    paymentConfirmation: WhatsAppTemplate | null;
    fullPaymentConfirmation: WhatsAppTemplate | null;
  }>({ bookingConfirmation: null, paymentConfirmation: null, fullPaymentConfirmation: null });
  const [activePreviewKey, setActivePreviewKey] = useState<string | null>(null);

  const canManageFinancial = user?.role === 'owner' || user?.role === 'manager';

  const loadBooking = async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ booking: BookingDetail }>(`/api/bookings/${params.id}`);
      setBooking(data.booking);
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to load booking.');
    } finally {
      setLoading(false);
    }
  };

  const loadWhatsAppTemplates = async () => {
    try {
      const data = await apiRequest<{
        phone: string;
        templates: {
          bookingConfirmation: WhatsAppTemplate;
          paymentConfirmation: WhatsAppTemplate | null;
          fullPaymentConfirmation: WhatsAppTemplate | null;
        };
      }>(`/api/communications/booking/${params.id}/templates`);
      setWaPhone(data.phone);
      setWaTemplates(data.templates);
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    void loadBooking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  useEffect(() => {
    if (tab === 'whatsapp') void loadWhatsAppTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const setAttendance = async (next: 'present' | 'absent') => {
    if (!booking) return;
    setAttendanceSaving(true);
    try {
      await apiRequest(`/api/bookings/${booking.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ attendance: next }),
      });
      setBooking((prev) =>
        prev ? { ...prev, attendance: next, attendanceManual: true } : prev
      );
      showToast('success', `Marked as ${next}.`);
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to update attendance.');
    } finally {
      setAttendanceSaving(false);
    }
  };

  const handleDownloadInvoice = async () => {
    if (!booking) return;
    setInvoiceBusy(true);
    try {
      await downloadAuthorizedFile(
        `/api/receipts/booking/${booking.id}/invoice-pdf`,
        `T2-Invoice-${booking.bookingCode}.pdf`
      );
      showToast('success', 'Invoice PDF downloaded.');
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to download invoice.');
    } finally {
      setInvoiceBusy(false);
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;
    setSaving(true);
    try {
      await apiRequest('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: booking.id,
          paymentType: payType,
          amount: Number(payAmount),
          paymentDate: payDate,
          paymentMethod: payMethod,
          transactionReference: payRef.trim(),
          notes: payNotes.trim(),
          allowOverpaymentAdjustment: allowOverride,
        }),
      });
      showToast('success', 'Payment recorded.');
      setPayOpen(false);
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
      setAllowOverride(false);
      await loadBooking();
      if (tab === 'whatsapp') await loadWhatsAppTemplates();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to record payment.');
    } finally {
      setSaving(false);
    }
  };

  const handleVoidPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/payments/${voidTarget.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ voidReason: voidReason.trim() }),
      });
      showToast('success', 'Payment voided.');
      setVoidTarget(null);
      setVoidReason('');
      await loadBooking();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to void payment.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateReceipt = async (paymentId: string) => {
    try {
      const res = await apiRequest<{ receipt: ReceiptRecord }>(`/api/receipts/payment/${paymentId}`, {
        method: 'POST',
      });
      showToast('success', `Receipt ${res.receipt.receiptNumber} generated.`);
      await downloadAuthorizedFile(
        `/api/receipts/${res.receipt.id}/pdf`,
        `T2-Receipt-${res.receipt.receiptNumber}.pdf`
      );
      await loadBooking();
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to generate receipt.');
    }
  };

  const copyMessage = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('success', 'Copied message.');
    } catch {
      showToast('error', 'Copy failed.');
    }
  };

  const markSent = async (tpl: WhatsAppTemplate) => {
    if (!booking) return;
    try {
      await apiRequest('/api/communications/mark-sent', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: booking.id,
          paymentId: tpl.paymentId ?? null,
          messageType: tpl.messageType,
          recipientPhone: waPhone,
          messageBody: tpl.messageBody,
          idempotencyKey: tpl.idempotencyKey,
        }),
      });
      showToast('success', 'Marked as sent.');
      await Promise.all([loadWhatsAppTemplates(), loadBooking()]);
    } catch (err) {
      showToast('error', err instanceof ApiError ? err.message : 'Unable to mark as sent.');
    }
  };

  const waItems = [
    { key: 'booking', label: 'Booking confirmation', tpl: waTemplates.bookingConfirmation },
    { key: 'payment', label: 'Payment confirmation', tpl: waTemplates.paymentConfirmation },
    { key: 'full', label: 'Full payment confirmation', tpl: waTemplates.fullPaymentConfirmation },
  ];

  const activePreview = waItems.find((x) => x.key === activePreviewKey && x.tpl) ?? null;

  return (
    <AppShell>
      {loading ? (
        <div className="t2-card">
          <Spinner label="Loading booking record..." />
        </div>
      ) : !booking ? (
        <div className="t2-card p-6 text-neutral-600">Booking not found.</div>
      ) : (
        <div className="space-y-4">
          {/* CRM Record Header — Attendance Present / Absent toggle (auto-present on start date) */}
          <div className="t2-card px-5 py-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <Link
                href="/analytics"
                className="t2-btn-ghost p-1.5 mt-0.5"
                aria-label="Back to analytics"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div className="min-w-0">
                <span className="text-sm font-medium text-neutral-500">{booking.bookingCode}</span>
                <h1 className="t2-page-title mt-0.5 truncate">
                  {booking.customer?.fullName || 'Unnamed customer draft'}
                </h1>
                <p className="text-sm text-neutral-500 mt-0.5">
                  {booking.packageName || 'No package'}
                  {booking.destination ? `, ${booking.destination}` : ''}
                  {booking.categoryName ? ` (${booking.categoryName})` : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Attendance Present / Absent Toggle */}
              <div
                className="inline-flex items-center rounded-md border border-neutral-300 bg-white overflow-hidden"
                role="group"
                aria-label="Attendance"
              >
                <button
                  type="button"
                  disabled={attendanceSaving}
                  onClick={() => void setAttendance('present')}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors ${
                    booking.attendance === 'present'
                      ? 'bg-success-600 text-white'
                      : 'text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  Present
                </button>
                <button
                  type="button"
                  disabled={attendanceSaving}
                  onClick={() => void setAttendance('absent')}
                  className={`px-3 py-1.5 text-sm font-medium border-l border-neutral-300 transition-colors ${
                    booking.attendance === 'absent'
                      ? 'bg-error-600 text-white'
                      : 'text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  Absent
                </button>
              </div>

              <button
                type="button"
                disabled={invoiceBusy}
                onClick={() => void handleDownloadInvoice()}
                title="Download Invoice PDF"
                className="t2-btn-secondary text-sm"
              >
                {invoiceBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileDown className="h-3.5 w-3.5 text-primary-500" />
                )}
                Invoice PDF
              </button>

              <button type="button" onClick={() => setPayOpen(true)} className="t2-btn-primary text-sm">
                <Plus className="h-3.5 w-3.5" />
                Record payment
              </button>
            </div>
          </div>

          {/* CRM 2-Column Record Workspace */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-start">
            {/* Main Left Column (Tabs + Content) */}
            <div className="xl:col-span-8 space-y-4">
              <div className="t2-card overflow-hidden">
                <div className="flex overflow-x-auto border-b border-neutral-200 px-2 bg-[#f8f9fb]">
                  {(
                    [
                      ['payments', `Payment ledger (${booking.payments.length})`],
                      ['whatsapp', 'WhatsApp & invoice'],
                      ['receipts', `PDF receipts (${booking.receipts.length})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTab(key)}
                      className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                        tab === key
                          ? 'border-primary-500 text-primary-600 bg-white'
                          : 'border-transparent text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Tab 1: Payment Ledger */}
                {tab === 'payments' ? (
                  <div>
                    {booking.payments.length === 0 ? (
                      <div className="p-8 text-center">
                        <p className="text-base font-medium text-neutral-800">No payments recorded yet</p>
                        <p className="text-sm text-neutral-500 mt-1">
                          Record an advance, installment, or final payment to update the balance.
                        </p>
                        <button
                          type="button"
                          onClick={() => setPayOpen(true)}
                          className="t2-btn-primary text-sm mt-4"
                        >
                          Record payment
                        </button>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="min-w-full border-collapse">
                          <thead>
                            <tr>
                              <th className="t2-table-th">Date</th>
                              <th className="t2-table-th">Type</th>
                              <th className="t2-table-th text-right">Amount</th>
                              <th className="t2-table-th">Method</th>
                              <th className="t2-table-th">Reference</th>
                              <th className="t2-table-th">Status</th>
                              <th className="t2-table-th text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {booking.payments.map((p) => (
                              <tr
                                key={p.id}
                                className={
                                  p.isVoided
                                    ? 'bg-neutral-50 opacity-60 line-through'
                                    : 'hover:bg-[#f8f9fb]'
                                }
                              >
                                <td className="t2-table-td whitespace-nowrap text-sm">
                                  {formatDate(p.paymentDate)}
                                </td>
                                <td className="t2-table-td capitalize text-sm">{p.paymentType}</td>
                                <td className="t2-table-td text-right tabular-nums font-medium">
                                  {p.paymentType === 'refund'
                                    ? `-${formatINR(p.amount)}`
                                    : formatINR(p.amount)}
                                </td>
                                <td className="t2-table-td text-sm">
                                  {PAYMENT_METHOD_LABELS[p.paymentMethod]}
                                </td>
                                <td className="t2-table-td text-sm text-neutral-600">
                                  {p.transactionReference || '—'}
                                </td>
                                <td className="t2-table-td">
                                  <StatusBadge status={p.isVoided ? 'voided' : 'completed'} />
                                </td>
                                <td className="t2-table-td text-right whitespace-nowrap space-x-3">
                                  {!p.isVoided ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleGenerateReceipt(p.id)}
                                      className="inline-flex items-center gap-1 text-sm font-medium text-primary-600 hover:underline"
                                    >
                                      <Receipt className="h-3.5 w-3.5" /> Receipt
                                    </button>
                                  ) : null}
                                  {!p.isVoided && canManageFinancial ? (
                                    <button
                                      type="button"
                                      onClick={() => setVoidTarget(p)}
                                      className="inline-flex items-center gap-1 text-sm font-medium text-error-600 hover:underline"
                                    >
                                      <Ban className="h-3.5 w-3.5" /> Void
                                    </button>
                                  ) : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : null}

                {/* Tab 2: Horizontal WhatsApp Doc Strip + Click-to-view + PDF Invoice icon */}
                {tab === 'whatsapp' ? (
                  <div className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-100">
                      <p className="text-sm text-neutral-600">
                        Click a message row to view it, copy in one click, or download the invoice PDF.
                      </p>
                      <button
                        type="button"
                        disabled={invoiceBusy}
                        onClick={() => void handleDownloadInvoice()}
                        className="t2-btn-secondary text-xs py-1.5 px-3"
                        title="Download full invoice PDF"
                      >
                        {invoiceBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FileDown className="h-3.5 w-3.5 text-primary-500" />
                        )}
                        Download Invoice PDF
                      </button>
                    </div>

                    {/* Compact horizontal rows */}
                    <div className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 overflow-hidden bg-white">
                      {waItems.map(({ key, label, tpl }) => {
                        const isOpen = activePreviewKey === key;
                        return (
                          <div
                            key={key}
                            className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors ${
                              isOpen ? 'bg-primary-50/40' : 'hover:bg-[#f8f9fb]'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={!tpl}
                              onClick={() => setActivePreviewKey(isOpen ? null : key)}
                              className="flex items-center gap-2.5 text-left min-w-0 flex-1 disabled:opacity-50"
                            >
                              <Eye className={`h-4 w-4 shrink-0 ${isOpen ? 'text-primary-600' : 'text-neutral-400'}`} />
                              <span className="font-medium text-neutral-900 text-sm truncate">
                                {label}
                              </span>
                              {tpl?.alreadySent ? <StatusBadge status="sent" /> : null}
                              {!tpl ? (
                                <span className="text-xs text-neutral-400">
                                  {key === 'full' ? '(Available when balance is ₹0)' : '(Record a payment first)'}
                                </span>
                              ) : null}
                            </button>

                            {tpl ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void copyMessage(tpl.messageBody)}
                                  className="t2-btn-secondary text-xs py-1 px-2.5"
                                  title="Copy message"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                  Copy
                                </button>

                                {isSafeWhatsAppUrl(tpl.whatsappUrl) ? (
                                  <a
                                    href={tpl.whatsappUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="t2-btn-primary text-xs py-1 px-2.5"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    WhatsApp
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                ) : null}

                                <button
                                  type="button"
                                  onClick={() => void handleDownloadInvoice()}
                                  disabled={invoiceBusy}
                                  className="t2-btn-ghost p-1.5 border border-neutral-200"
                                  title="Download Invoice PDF"
                                  aria-label="Download Invoice PDF"
                                >
                                  <FileDown className="h-4 w-4 text-primary-600" />
                                </button>

                                {!tpl.alreadySent ? (
                                  <button
                                    type="button"
                                    onClick={() => void markSent(tpl)}
                                    className="t2-btn-ghost text-xs py-1 px-2 text-success-700"
                                    title="Mark as sent"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Mark sent
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    {/* Message Preview Drawer (opens ONLY on click) */}
                    {activePreview && activePreview.tpl ? (
                      <div className="rounded-lg border border-neutral-200 bg-[#f8f9fb] overflow-hidden">
                        <div className="flex items-center justify-between px-4 py-2 border-b border-neutral-200 bg-white">
                          <span className="text-xs font-bold text-neutral-700">
                            {activePreview.label}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void copyMessage(activePreview.tpl!.messageBody)}
                              className="text-xs font-medium text-primary-600 hover:underline inline-flex items-center gap-1"
                            >
                              <Copy className="h-3 w-3" /> Copy text
                            </button>
                            <button
                              type="button"
                              onClick={() => setActivePreviewKey(null)}
                              className="p-0.5 text-neutral-400 hover:text-neutral-800"
                              aria-label="Close message preview"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        <pre className="whitespace-pre-wrap p-4 text-sm font-sans text-neutral-800 leading-relaxed">
                          {activePreview.tpl.messageBody}
                        </pre>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Tab 3: PDF Receipts */}
                {tab === 'receipts' ? (
                  <div>
                    <div className="px-4 py-3 border-b border-neutral-100 text-xs text-neutral-500">
                      Individual payment receipts. For the full booking invoice, click Invoice PDF in the header.
                    </div>
                    {booking.receipts.length === 0 ? (
                      <p className="p-6 text-sm text-neutral-500">
                        No receipts generated yet. Open the Payment ledger tab and click Receipt on any transaction.
                      </p>
                    ) : (
                      <table className="min-w-full border-collapse">
                        <thead>
                          <tr>
                            <th className="t2-table-th">Receipt number</th>
                            <th className="t2-table-th">Generated</th>
                            <th className="t2-table-th">Generated by</th>
                            <th className="t2-table-th text-right">Downloads</th>
                            <th className="t2-table-th text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {booking.receipts.map((r) => (
                            <tr key={r.id} className="hover:bg-[#f8f9fb]">
                              <td className="t2-table-td font-medium">{r.receiptNumber}</td>
                              <td className="t2-table-td text-sm text-neutral-600">
                                {formatDate(r.generatedAt)}
                              </td>
                              <td className="t2-table-td text-sm text-neutral-600">
                                {r.generatedByName || '—'}
                              </td>
                              <td className="t2-table-td text-right tabular-nums">{r.printCount}</td>
                              <td className="t2-table-td text-right space-x-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void downloadAuthorizedFile(
                                      `/api/receipts/${r.id}/pdf`,
                                      `T2-Receipt-${r.receiptNumber}.pdf`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-sm font-medium text-primary-600 hover:underline"
                                >
                                  <Download className="h-3.5 w-3.5" /> Download
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void downloadAuthorizedFile(
                                      `/api/receipts/${r.id}/pdf?inline=true`,
                                      `T2-Receipt-${r.receiptNumber}.pdf`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-sm font-medium text-neutral-700 hover:underline"
                                >
                                  <Printer className="h-3.5 w-3.5" /> Print copy
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Right Compact CRM Summary Rail (GST card removed!) */}
            <aside className="xl:col-span-4 space-y-4">
              <section className="t2-card p-4 space-y-3">
                <h2 className="text-base font-bold text-neutral-900">Payment summary</h2>
                <dl className="divide-y divide-neutral-100 text-base">
                  <div className="flex justify-between py-1.5">
                    <dt className="text-neutral-500">Package total (incl. GST)</dt>
                    <dd className="tabular-nums text-neutral-700">
                      {formatINR(booking.packageAmount)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <dt className="text-neutral-500">Discount</dt>
                    <dd className="tabular-nums text-neutral-700">
                      {formatINR(booking.discountAmount)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <dt className="text-neutral-700 font-medium">Agreed amount</dt>
                    <dd className="tabular-nums font-bold text-neutral-900">
                      {formatINR(booking.finalAgreedAmount)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <dt className="text-neutral-500">Received (net)</dt>
                    <dd className="tabular-nums font-bold text-success-700">
                      {formatINR(booking.paymentSummary.netReceived)}
                    </dd>
                  </div>
                  <div className="flex justify-between pt-2.5">
                    <dt className="font-bold text-neutral-900">Outstanding</dt>
                    <dd className="tabular-nums text-2xl font-bold text-primary-600">
                      {formatINR(booking.paymentSummary.outstandingBalance)}
                    </dd>
                  </div>
                </dl>
                {booking.priceOverridden ? (
                  <div className="rounded-md bg-warning-50 border border-warning-500/30 px-3 py-2 text-xs text-warning-700">
                    <strong>Price override:</strong> {booking.priceOverrideReason || 'Applied manually'}
                  </div>
                ) : null}
              </section>

              <section className="t2-card p-4 space-y-3">
                <h2 className="text-base font-bold text-neutral-900">Booking details</h2>
                <dl className="space-y-2.5 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="t2-field-label">Customer</dt>
                    <dd className="text-right">
                      <Link
                        href={`/customers/${booking.customerId}`}
                        className="font-medium text-primary-600 hover:underline"
                      >
                        {booking.customer?.customerCode ?? '—'}
                      </Link>
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="t2-field-label">Mobile</dt>
                    <dd className="t2-field-value text-right">{booking.customer?.primaryMobile || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="t2-field-label">Travel dates</dt>
                    <dd className="t2-field-value text-right">
                      {formatDateRange(booking.travelStart, booking.travelEnd)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="t2-field-label">Passengers</dt>
                    <dd className="t2-field-value text-right capitalize">
                      {booking.numberOfPersons ?? '—'} ({booking.customerType ?? 'not set'})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="t2-field-label">Booked on</dt>
                    <dd className="t2-field-value text-right">{formatDate(booking.bookingDate)}</dd>
                  </div>
                </dl>
                {booking.bookingNotes ? (
                  <div className="border-t border-neutral-100 pt-2.5 text-sm">
                    <p className="t2-field-label mb-1">Description</p>
                    <p className="text-neutral-700 whitespace-pre-wrap">{booking.bookingNotes}</p>
                  </div>
                ) : null}
              </section>
            </aside>
          </div>

          {/* Add Payment Modal */}
          <Modal open={payOpen} onClose={() => setPayOpen(false)} title="Record payment">
            <form onSubmit={handleAddPayment} className="space-y-4">
              <div className="rounded-md bg-[#f8f9fb] border border-neutral-200 px-3 py-2 text-sm flex justify-between">
                <span className="text-neutral-600">Outstanding balance</span>
                <strong className="text-primary-600 tabular-nums">
                  {formatINR(booking.paymentSummary.outstandingBalance)}
                </strong>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="t2-label">Payment type</label>
                  <select
                    value={payType}
                    onChange={(e) => setPayType(e.target.value as PaymentType)}
                    className="t2-input"
                  >
                    <option value="advance">Advance</option>
                    <option value="installment">Installment</option>
                    <option value="final">Final payment</option>
                    {canManageFinancial ? <option value="refund">Refund</option> : null}
                    {canManageFinancial ? <option value="adjustment">Adjustment</option> : null}
                  </select>
                </div>
                <div>
                  <label className="t2-label">Amount (INR)</label>
                  <input
                    required
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Payment date</label>
                  <input
                    required
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="t2-input"
                  />
                </div>
                <div>
                  <label className="t2-label">Method</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="t2-input"
                  >
                    <option value="upi">UPI</option>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="t2-label">Transaction reference</label>
                  <input
                    type="text"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="UTR, cheque, or card ref"
                    className="t2-input"
                  />
                </div>
                <div className="col-span-2">
                  <label className="t2-label">Notes</label>
                  <textarea
                    rows={2}
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                    className="t2-input"
                  />
                </div>
              </div>
              {canManageFinancial ? (
                <label className="flex items-center gap-2 text-xs text-neutral-600">
                  <input
                    type="checkbox"
                    checked={allowOverride}
                    onChange={(e) => setAllowOverride(e.target.checked)}
                    className="accent-primary-500"
                  />
                  Allow audited adjustment exceeding current balance
                </label>
              ) : null}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPayOpen(false)} className="t2-btn-secondary text-sm">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="t2-btn-primary text-sm">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Save payment
                </button>
              </div>
            </form>
          </Modal>

          {/* Void Payment Modal */}
          <Modal open={Boolean(voidTarget)} onClose={() => setVoidTarget(null)} title="Void payment">
            <form onSubmit={handleVoidPayment} className="space-y-4">
              <p className="text-sm text-neutral-600">
                Voiding keeps the transaction in history with your reason and recalculates the booking balance.
              </p>
              <div>
                <label className="t2-label">Reason for voiding</label>
                <textarea
                  required
                  minLength={3}
                  rows={3}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  className="t2-input"
                  placeholder="Duplicate entry or bounced transfer"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setVoidTarget(null)} className="t2-btn-secondary text-sm">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="t2-btn-danger text-sm">
                  Void payment
                </button>
              </div>
            </form>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}
