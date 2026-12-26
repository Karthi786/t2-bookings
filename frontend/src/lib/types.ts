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
export type EnquiryStatus = 'follow_up' | 'interested' | 'converted' | 'lost';
export type FollowUpBucket = 'overdue' | 'due_today' | 'upcoming' | 'stopped' | 'none';

export interface EnquiryRecord {
  id: string;
  enquiryCode: string;
  fullName: string;
  mobileNumber: string;
  interestedDestination: string;
  interestedPackageId: string | null;
  interestedPackageName: string;
  interestedDepartureId: string | null;
  numberOfPersons: number | null;
  expectedTravelDate: string | null;
  expectedTravelEndDate: string | null;
  enquirySource: CustomerSource | null;
  notes: string;
  status: EnquiryStatus;
  nextFollowUpDate: string | null;
  followUpBucket: FollowUpBucket;
  assignedEmployeeId: string;
  assignedEmployeeName: string;
  convertedCustomerId: string | null;
  convertedBookingId: string | null;
  convertedBookingCode?: string | null;
  convertedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EnquiryActivity {
  id: string;
  activityType: string;
  summary: string;
  metadata?: Record<string, unknown> | null;
  actorName: string;
  createdAt: string;
}

export interface EnquiryDuplicateMatches {
  enquiries: Array<{
    id: string | null;
    enquiryCode: string;
    fullName: string;
    status: EnquiryStatus;
    assignedEmployeeName: string;
    createdAt: string;
    canOpen: boolean;
  }>;
  customers: Array<{
    id: string;
    customerCode: string;
    fullName: string;
    primaryMobile: string;
  }>;
}

export interface EnquirySummary {
  followUpCount: number;
  interestedCount: number;
  convertedCount: number;
  lostCount: number;
  totalCount: number;
}

export const ENQUIRY_STATUS_LABELS: Record<EnquiryStatus, string> = {
  follow_up: 'Follow-up',
  interested: 'Interested',
  converted: 'Converted',
  lost: 'Lost',
};

export const ENQUIRY_STATUSES: EnquiryStatus[] = [
  'follow_up',
  'interested',
  'converted',
  'lost',
];

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
}

export interface PackageCategory {
  id: string;
  name: string;
  pricingUnit: PricingUnit;
  price: number;
  description: string;
  isActive: boolean;
  isReferenced?: boolean;
}

export interface PackageDeparture {
  id: string;
  startDate: string;
  endDate: string;
  availableSeats: number | null;
  bookedSeats?: number;
  status: DepartureStatus;
  notes: string;
  isActive: boolean;
  isReferenced?: boolean;
}

export interface TravelPackage {
  id: string;
  name: string;
  destination: string;
  description: string;
  durationDays: number | null;
  durationNights: number | null;
  itinerary: string;
  status: PackageStatus;
  bookingCount?: number;
  categories: PackageCategory[];
  departures: PackageDeparture[];
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsSummary {
  totalPackages: number;
  activePackages: number;
  totalCustomers: number;
  totalBookings: number;
  totalPassengers: number;
  totalPackageValue: number;
  totalAdvanceReceived: number;
  totalRefunds: number;
  outstandingBalance: number;
  upcomingPrograms: number;
  inProgressPrograms: number;
  completedPrograms: number;
  totalPaymentTransactions: number;
  gstApplicableCount: number;
  gstPaidCount: number;
  gstPartiallyPaidCount: number;
  gstPendingCount: number;
  totalGstCollected: number;
  totalGstPending: number;
}

export interface AnalyticsRow {
  id: string;
  bookingCode: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  primaryMobile: string;
  whatsappNumber: string;
  email: string;
  destination: string;
  packageId: string | null;
  packageName: string;
  categoryId: string | null;
  categoryName: string;
  travelStart: string | null;
  travelEnd: string | null;
  customerType: string | null;
  numberOfPersons: number;
  finalAgreedAmount: number;
  netReceived: number;
  outstandingBalance: number;
  paymentStatus: DerivedPaymentStatus;
  paymentMethods: string[];
  gstApplicable: boolean;
  gstAmount: number;
  gstPaidAmount: number;
  gstOutstanding: number;
  gstStatus: GstStatus;
  bookingStatus: BookingStatus;
  programStatus: ProgramStatus;
  customerSource: string | null;
  assignedEmployeeName: string;
  bookingDate: string;
  createdAt: string;
}

export interface CustomerListItem {
  id: string;
  customerCode: string;
  fullName: string;
  primaryMobile: string;
  whatsappNumber: string;
  email: string;
  customerType: CustomerType | null;
  customerSource: CustomerSource | null;
  bookingsCount: number;
  totalValue: number;
  totalReceived: number;
  totalOutstanding: number;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  paymentType: PaymentType;
  amount: number;
  paymentDate: string;
  paymentMethod: PaymentMethod;
  transactionReference: string;
  notes: string;
  isVoided: boolean;
  voidReason: string | null;
  voidedAt?: string | null;
  voidedByName?: string;
  recordedByName?: string;
  createdAt: string;
}

export interface GstRecord {
  id: string;
  gstApplicable: boolean;
  gstPercentage: number;
  gstAmount: number;
  gstPaidAmount: number;
  gstOutstanding: number;
  gstin: string;
  gstInvoiceRef: string;
  gstStatus: GstStatus;
  notes?: string;
  transactions?: Array<{
    id: string;
    amount: number;
    paymentDate: string;
    paymentMethod: PaymentMethod;
    transactionReference: string;
    notes: string;
    recordedByName: string;
    createdAt: string;
  }>;
}

export interface ReceiptRecord {
  id: string;
  receiptNumber: string;
  paymentId: string;
  printCount: number;
  generatedAt: string;
  generatedByName: string;
}

export const DESTINATIONS = [
  'Ladakh',
  'Manali',
  'Kashmir',
  'Andaman',
  'Darjeeling',
  'Gangtok',
  'Kerala',
  'Spiti',
  'Meghalaya',
  'Other',
];

export const PRICING_UNIT_LABELS: Record<PricingUnit, string> = {
  per_person: 'Per Person',
  per_couple: 'Per Couple',
  per_vehicle: 'Per Vehicle',
  fixed_group: 'Fixed Group',
};

export const CUSTOMER_SOURCE_LABELS: Record<CustomerSource, string> = {
  whatsapp: 'WhatsApp',
  phone_call: 'Phone Call',
  instagram: 'Instagram',
  website: 'Website',
  referral: 'Referral',
  other: 'Other',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  upi: 'UPI',
  bank_transfer: 'Bank Transfer',
  cash: 'Cash',
  card: 'Card',
  other: 'Other',
};
