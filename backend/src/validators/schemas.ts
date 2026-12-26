import { z } from 'zod';

const passwordStrength = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Employee name is required').max(120),
    email: z.string().trim().email('Enter a valid email-style login ID').max(254),
    password: passwordStrength,
    confirmPassword: z.string().min(1, 'Please confirm your password').max(128),
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export const loginSchema = z
  .object({
    email: z.string().trim().email('Enter a valid login ID').max(254),
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export const refreshSchema = z
  .object({
    refreshToken: z.string().min(10, 'Refresh token is required').max(2048),
  })
  .strict();

export const updateSettingsSchema = z
  .object({
    registrationEnabled: z.boolean().optional(),
    companyName: z.string().trim().min(1).max(120).optional(),
    defaultGstRate: z.number().finite().min(0).max(100).optional(),
  })
  .strict();

export const updateEmployeeSchema = z
  .object({
    role: z.enum(['owner', 'manager', 'team']).optional(),
    isActive: z.boolean().optional(),
    fullName: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

export const clearDataSchema = z
  .object({
    confirmationText: z
      .string()
      .trim()
      .refine((v) => v.toLowerCase() === 'confirm', {
        message: 'Type "confirm" to permanently clear entered data.',
      }),
  })
  .strict();

export const categoryInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Category name is required').max(120),
    pricingUnit: z.enum(['per_person', 'per_couple', 'per_vehicle', 'fixed_group']),
    price: z.number().finite().min(0, 'Price must be non-negative').max(99999999.99),
    description: z.string().trim().max(2000).optional().default(''),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

export const departureInputSchema = z
  .object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
    availableSeats: z.number().int().min(0).max(10000).nullable().optional(),
    status: z.enum(['available', 'full', 'closed']).optional().default('available'),
    notes: z.string().trim().max(2000).optional().default(''),
    isActive: z.boolean().optional().default(true),
  })
  .strict()
  .refine((d) => d.endDate >= d.startDate, {
    path: ['endDate'],
    message: 'End date must be on or after start date',
  });

export const createPackageSchema = z
  .object({
    name: z.string().trim().min(1, 'Package name is required').max(180),
    destination: z.string().trim().max(120).optional().default(''),
    description: z.string().trim().max(4000).optional().default(''),
    durationDays: z.number().int().min(1).max(365).nullable().optional(),
    durationNights: z.number().int().min(0).max(365).nullable().optional(),
    itinerary: z.string().trim().max(20000).optional().default(''),
    status: z.enum(['draft', 'active', 'inactive']).optional().default('draft'),
    categories: z.array(categoryInputSchema).max(50).optional().default([]),
    departures: z.array(departureInputSchema).max(100).optional().default([]),
  })
  .strict()
  .refine((p) => p.status !== 'active' || p.destination.trim().length > 0, {
    path: ['destination'],
    message: 'Active packages must have a destination',
  });

export const updatePackageSchema = z
  .object({
    name: z.string().trim().min(1).max(180).optional(),
    destination: z.string().trim().max(120).optional(),
    description: z.string().trim().max(4000).optional(),
    durationDays: z.number().int().min(1).max(365).nullable().optional(),
    durationNights: z.number().int().min(0).max(365).nullable().optional(),
    itinerary: z.string().trim().max(20000).optional(),
    status: z.enum(['draft', 'active', 'inactive']).optional(),
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    pricingUnit: z.enum(['per_person', 'per_couple', 'per_vehicle', 'fixed_group']).optional(),
    price: z.number().finite().min(0).max(99999999.99).optional(),
    description: z.string().trim().max(2000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const updateDepartureSchema = z
  .object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    availableSeats: z.number().int().min(0).max(10000).nullable().optional(),
    status: z.enum(['available', 'full', 'closed']).optional(),
    notes: z.string().trim().max(2000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

const optionalEmail = z
  .string()
  .trim()
  .max(254)
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => !v || z.string().email().safeParse(v).success, {
    message: 'Enter a valid email address',
  });

const optionalPhone = z
  .string()
  .trim()
  .max(32)
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => !v || /^[+\d\s\-()]{5,32}$/.test(v), {
    message: 'Enter a valid phone number',
  });

export const customerFieldsSchema = z
  .object({
    fullName: optionalText(180),
    primaryMobile: optionalPhone,
    whatsappNumber: optionalPhone,
    email: optionalEmail,
    alternateMobile: optionalPhone,
    customerType: z.enum(['solo', 'couple', 'group']).nullable().optional(),
    description: z.string().trim().max(4000).optional().default(''),
    internalNotes: z.string().trim().max(4000).optional().default(''),
    specialRequirements: z.string().trim().max(4000).optional().default(''),
    customerSource: z
      .enum(['whatsapp', 'phone_call', 'instagram', 'website', 'referral', 'other'])
      .nullable()
      .optional(),
    paymentQrShared: z.boolean().nullable().optional(),
  })
  .strict();

export const initialPaymentSchema = z
  .object({
    amount: z.number().finite().positive('Advance amount must be greater than zero').max(99999999.99),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    paymentMethod: z.enum(['upi', 'bank_transfer', 'cash', 'card', 'other']).optional().default('upi'),
    transactionReference: z.string().trim().max(180).optional().default(''),
    notes: z.string().trim().max(2000).optional().default(''),
  })
  .strict();

export const createCustomerWithBookingSchema = z
  .object({
    customer: customerFieldsSchema.optional().default({}),
    existingCustomerId: z.string().uuid().nullable().optional(),
    enquiryId: z.string().uuid().nullable().optional(),
    booking: z
      .object({
        packageId: z.string().uuid().nullable().optional(),
        categoryId: z.string().uuid().nullable().optional(),
        categoryItems: z
          .array(
            z
              .object({
                categoryId: z.string().uuid(),
                quantity: z.number().int().min(1).max(500),
              })
              .strict()
          )
          .max(50)
          .optional(),
        departureId: z.string().uuid().nullable().optional(),
        customerType: z.enum(['solo', 'couple', 'group']).nullable().optional(),
        numberOfPersons: z.number().int().min(1).max(500).nullable().optional(),
        packageAmount: z.number().finite().min(0).max(99999999.99).optional(),
        discountAmount: z.number().finite().min(0).max(99999999.99).optional().default(0),
        finalAgreedAmount: z.number().finite().min(0).max(99999999.99).optional(),
        priceOverrideReason: z.string().trim().max(500).nullable().optional(),
        bookingStatus: z.enum(['draft', 'enquiry', 'confirmed', 'cancelled']).optional().default('draft'),
        programStatus: z.enum(['upcoming', 'in_progress', 'completed']).optional().default('upcoming'),
        assignedEmployeeId: z.string().uuid().nullable().optional(),
        bookingNotes: z.string().trim().max(4000).optional().default(''),
        internalNotes: z.string().trim().max(4000).optional().default(''),
        specialRequirements: z.string().trim().max(4000).optional().default(''),
        customerSource: z
          .enum(['whatsapp', 'phone_call', 'instagram', 'website', 'referral', 'other'])
          .nullable()
          .optional(),
        paymentQrShared: z.boolean().nullable().optional(),
      })
      .strict(),
    initialPayment: initialPaymentSchema.nullable().optional(),
  })
  .strict();

export const updateCustomerSchema = customerFieldsSchema.partial().strict();

export const updateBookingSchema = z
  .object({
    customerType: z.enum(['solo', 'couple', 'group']).nullable().optional(),
    numberOfPersons: z.number().int().min(1).max(500).nullable().optional(),
    packageAmount: z.number().finite().min(0).max(99999999.99).optional(),
    discountAmount: z.number().finite().min(0).max(99999999.99).optional(),
    finalAgreedAmount: z.number().finite().min(0).max(99999999.99).optional(),
    priceOverrideReason: z.string().trim().max(500).nullable().optional(),
    bookingStatus: z.enum(['draft', 'enquiry', 'confirmed', 'cancelled']).optional(),
    programStatus: z.enum(['upcoming', 'in_progress', 'completed']).optional(),
    attendance: z.enum(['present', 'absent']).optional(),
    assignedEmployeeId: z.string().uuid().nullable().optional(),
    bookingNotes: z.string().trim().max(4000).optional(),
    internalNotes: z.string().trim().max(4000).optional(),
    specialRequirements: z.string().trim().max(4000).optional(),
    customerSource: z
      .enum(['whatsapp', 'phone_call', 'instagram', 'website', 'referral', 'other'])
      .nullable()
      .optional(),
    paymentQrShared: z.boolean().nullable().optional(),
  })
  .strict();

export const createPaymentSchema = z
  .object({
    bookingId: z.string().uuid('Booking ID is required'),
    paymentType: z.enum(['advance', 'installment', 'final', 'refund', 'adjustment']).default('installment'),
    amount: z.number().finite().positive('Amount must be greater than zero').max(99999999.99),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
    paymentMethod: z.enum(['upi', 'bank_transfer', 'cash', 'card', 'other']).default('upi'),
    transactionReference: z.string().trim().max(180).optional().default(''),
    notes: z.string().trim().max(2000).optional().default(''),
    allowOverpaymentAdjustment: z.boolean().optional().default(false),
  })
  .strict();

export const voidPaymentSchema = z
  .object({
    voidReason: z.string().trim().min(3, 'Provide a reason for voiding').max(500),
  })
  .strict();

export const upsertGstSchema = z
  .object({
    gstApplicable: z.boolean(),
    gstPercentage: z.number().finite().min(0).max(100).optional().default(0),
    gstAmountOverride: z.number().finite().min(0).max(99999999.99).nullable().optional(),
    gstin: z.string().trim().max(32).optional().default(''),
    gstInvoiceRef: z.string().trim().max(120).optional().default(''),
    notes: z.string().trim().max(2000).optional().default(''),
  })
  .strict();

export const createGstTransactionSchema = z
  .object({
    amount: z.number().finite().positive('GST payment amount must be positive').max(99999999.99),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    paymentMethod: z.enum(['upi', 'bank_transfer', 'cash', 'card', 'other']).default('upi'),
    transactionReference: z.string().trim().max(180).optional().default(''),
    notes: z.string().trim().max(2000).optional().default(''),
  })
  .strict();

export const logCommunicationSchema = z
  .object({
    bookingId: z.string().uuid(),
    paymentId: z.string().uuid().nullable().optional(),
    messageType: z.enum([
      'booking_confirmation',
      'payment_confirmation',
      'full_payment_confirmation',
      'custom',
    ]),
    recipientPhone: z.string().trim().max(32),
    messageBody: z.string().trim().min(1).max(4000),
    idempotencyKey: z.string().trim().min(4).max(160).optional(),
  })
  .strict();

export const analyticsFilterSchema = z.object({
  search: z.string().max(120).optional(),
  packageId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  departureId: z.string().uuid().optional(),
  destination: z.string().max(120).optional(),
  travelFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  travelTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  createdFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  createdTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  bookingStatus: z.enum(['draft', 'enquiry', 'confirmed', 'cancelled']).optional(),
  programStatus: z.enum(['upcoming', 'in_progress', 'completed']).optional(),
  customerType: z.enum(['solo', 'couple', 'group']).optional(),
  customerSource: z
    .enum(['whatsapp', 'phone_call', 'instagram', 'website', 'referral', 'other'])
    .optional(),
  assignedEmployeeId: z.string().uuid().optional(),
  paymentStatus: z.enum(['pending', 'partially_paid', 'fully_paid', 'overpaid_adjustment']).optional(),
  paymentMethod: z.enum(['upi', 'bank_transfer', 'cash', 'card', 'other']).optional(),
  gstStatus: z.enum(['not_applicable', 'pending', 'partially_paid', 'paid']).optional(),
  hasOutstanding: z.enum(['true', 'false']).optional(),
  minPax: z.coerce.number().int().min(1).max(500).optional(),
  maxPax: z.coerce.number().int().min(1).max(500).optional(),
  bookingCode: z.string().max(40).optional(),
  customerName: z.string().max(120).optional(),
  mobile: z.string().max(32).optional(),
  categoryName: z.string().max(120).optional(),
  sortBy: z
    .enum(['created_at', 'booking_date', 'travel_start_snapshot', 'final_agreed_amount', 'booking_code', 'number_of_persons'])
    .optional()
    .default('created_at'),
  sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
  page: z.coerce.number().int().min(1).max(500).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(200).optional().default(25),
});

export const exportFilterSchema = analyticsFilterSchema.extend({
  reportType: z
    .enum([
      'bookings',
      'customers',
      'packages',
      'destination',
      'monthly',
      'program',
      'date_range',
      'payments',
      'outstanding',
      'gst_collection',
      'gst_pending',
      'completed',
    ])
    .optional()
    .default('bookings'),
});

// -----------------------------------------------------------------------------
// Enquiry Management Schemas (exact 5-stage pipeline)
// -----------------------------------------------------------------------------
const optionalDate = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), {
    message: 'Enter a valid date (YYYY-MM-DD)',
  });

export const enquiryStatusEnum = z.enum(
  ['follow_up', 'interested', 'converted', 'lost'],
  {
    errorMap: () => ({ message: 'Select a valid status (Follow-up, Interested, Converted, or Lost).' }),
  }
);

export const createEnquirySchema = z
  .object({
    fullName: optionalText(180),
    mobileNumber: optionalPhone,
    interestedDestination: optionalText(120),
    interestedPackageId: z.string().uuid().nullable().optional(),
    interestedDepartureId: z.string().uuid().nullable().optional(),
    numberOfPersons: z.number().int().min(1).max(500).nullable().optional(),
    enquirySource: z
      .enum(['whatsapp', 'phone_call', 'instagram', 'website', 'referral', 'other'])
      .nullable()
      .optional(),
    nextFollowUpDate: optionalDate,
    notes: z.string().trim().max(4000).optional().default(''),
    status: enquiryStatusEnum,
  })
  .strict();

export const updateEnquirySchema = z
  .object({
    fullName: optionalText(180),
    mobileNumber: optionalPhone,
    interestedDestination: optionalText(120),
    interestedPackageId: z.string().uuid().nullable().optional(),
    interestedDepartureId: z.string().uuid().nullable().optional(),
    numberOfPersons: z.number().int().min(1).max(500).nullable().optional(),
    enquirySource: z
      .enum(['whatsapp', 'phone_call', 'instagram', 'website', 'referral', 'other'])
      .nullable()
      .optional(),
    nextFollowUpDate: optionalDate,
    notes: z.string().trim().max(4000).optional(),
    status: enquiryStatusEnum.optional(),
    assignedEmployeeId: z.string().uuid().optional(),
  })
  .strict();

export const enquiryNoteSchema = z
  .object({
    note: z.string().trim().min(1, 'Note cannot be empty').max(2000),
  })
  .strict();

export const enquiryQuerySchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    status: enquiryStatusEnum.optional(),
    destination: z.string().trim().max(120).optional(),
    packageId: z.string().uuid().optional(),
    departureId: z.string().uuid().optional(),
    assignedEmployeeId: z.string().uuid().optional(),
    sortBy: z
      .enum(['created_at', 'next_follow_up_date', 'expected_travel_date', 'enquiry_code'])
      .optional()
      .default('created_at'),
    sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
    page: z.coerce.number().int().min(1).max(1000).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .strict();
