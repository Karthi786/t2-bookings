import { fromPaise, toPaise } from '../lib/sanitize';
import type { DerivedPaymentStatus, PaymentSummary } from '../types/domain';

export interface PaymentRowLike {
  amount: number | string;
  payment_type: string;
  is_voided?: boolean;
}

/**
 * Computes authoritative payment totals in integer paise from persisted payment rows.
 * Refunds subtract from netReceived; voided records are ignored in totals while retained in history.
 */
export function computePaymentSummary(
  finalAgreedAmount: number | string,
  payments: PaymentRowLike[]
): PaymentSummary {
  const agreedPaise = Math.max(0, toPaise(Number(finalAgreedAmount) || 0));
  let receivedPaise = 0;
  let refundedPaise = 0;
  let validCount = 0;

  for (const p of payments) {
    if (p.is_voided) continue;
    const amtPaise = toPaise(Number(p.amount) || 0);
    if (amtPaise <= 0) continue;
    validCount += 1;
    if (p.payment_type === 'refund') {
      refundedPaise += amtPaise;
    } else {
      receivedPaise += amtPaise;
    }
  }

  const netPaise = receivedPaise - refundedPaise;
  const outstandingPaise = Math.max(0, agreedPaise - netPaise);

  let paymentStatus: DerivedPaymentStatus;
  if (netPaise > agreedPaise && agreedPaise > 0) {
    paymentStatus = 'overpaid_adjustment';
  } else if (agreedPaise > 0 && netPaise >= agreedPaise) {
    paymentStatus = 'fully_paid';
  } else if (agreedPaise === 0 && netPaise === 0 && validCount === 0) {
    paymentStatus = 'pending';
  } else if (netPaise > 0) {
    paymentStatus = 'partially_paid';
  } else {
    paymentStatus = 'pending';
  }

  return {
    totalReceived: fromPaise(receivedPaise),
    totalRefunded: fromPaise(refundedPaise),
    netReceived: fromPaise(netPaise),
    outstandingBalance: fromPaise(outstandingPaise),
    paymentCount: validCount,
    paymentStatus,
  };
}
