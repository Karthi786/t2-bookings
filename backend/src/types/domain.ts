export type UserRole = 'owner' | 'manager' | 'team';

export type PackageStatus = 'draft' | 'active' | 'inactive';
export type PricingUnit = 'per_person' | 'per_couple' | 'per_vehicle' | 'fixed_group';
export type DepartureStatus = 'available' | 'full' | 'closed';

export type CustomerType = 'solo' | 'couple' | 'group';
export type CustomerSource =
  | 'whatsapp'
  | 'phone_call'
  | 'instagram'
  | 'website'
  | 'referral'
  | 'other';

export type BookingStatus = 'draft' | 'enquiry' | 'confirmed' | 'cancelled';
export type ProgramStatus = 'upcoming' | 'in_progress' | 'completed';

export type PaymentMethod = 'upi' | 'bank_transfer' | 'cash' | 'card' | 'other';
export type PaymentType = 'advance' | 'installment' | 'final' | 'refund' | 'adjustment';
export type DerivedPaymentStatus = 'pending' | 'partially_paid' | 'fully_paid' | 'overpaid_adjustment';

export type GstStatus = 'not_applicable' | 'pending' | 'partially_paid' | 'paid';
export type CommunicationType =
  | 'booking_confirmation'
  | 'payment_confirmation'
  | 'full_payment_confirmation'
  | 'custom';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
}

export interface PaymentSummary {
  totalReceived: number;
  totalRefunded: number;
  netReceived: number;
  outstandingBalance: number;
  paymentCount: number;
  paymentStatus: DerivedPaymentStatus;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      accessToken?: string;
      requestId?: string;
    }
  }
}
