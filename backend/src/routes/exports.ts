import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { asyncHandler } from '../lib/errors';
import { sanitizeDownloadFilename } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import {
  buildCsvBuffer,
  buildSummaryPdfBuffer,
  buildXlsxBuffer,
  type ExportColumn,
} from '../lib/exportUtils';
import { requireAuth } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';
import { exportFilterSchema } from '../validators/schemas';
import {
  queryFilteredAnalytics,
  type AnalyticsFilters,
  type EnrichedBookingRow,
} from '../services/analyticsService';

export const exportsRouter = Router();

exportsRouter.use(requireAuth);

const bookingColumns: ExportColumn<EnrichedBookingRow>[] = [
  { header: 'Booking ID', key: 'bookingCode', width: 16, value: (r) => r.bookingCode },
  { header: 'Customer', key: 'customerName', width: 22, value: (r) => r.customerName },
  { header: 'Contact', key: 'primaryMobile', width: 16, value: (r) => r.primaryMobile },
  { header: 'Destination', key: 'destination', width: 16, value: (r) => r.destination },
  { header: 'Package', key: 'packageName', width: 24, value: (r) => r.packageName },
  { header: 'Category', key: 'categoryName', width: 16, value: (r) => r.categoryName },
  { header: 'Travel Start', key: 'travelStart', width: 14, value: (r) => r.travelStart ?? '' },
  { header: 'Travel End', key: 'travelEnd', width: 14, value: (r) => r.travelEnd ?? '' },
  { header: 'Pax', key: 'numberOfPersons', width: 8, value: (r) => r.numberOfPersons, numeric: true },
  { header: 'Value', key: 'finalAgreedAmount', width: 15, value: (r) => r.finalAgreedAmount, numeric: true },
  { header: 'Received', key: 'netReceived', width: 15, value: (r) => r.netReceived, numeric: true },
  { header: 'Balance', key: 'outstandingBalance', width: 15, value: (r) => r.outstandingBalance, numeric: true },
  { header: 'Payment Status', key: 'paymentStatus', width: 16, value: (r) => r.paymentStatus.replace(/_/g, ' ') },
  { header: 'Created', key: 'bookingDate', width: 14, value: (r) => r.bookingDate.slice(0, 10) },
];

const reportTitleMap: Record<string, string> = {
  bookings: 'Booking & Customer Analytics Report',
  customers: 'Customer Records Report',
  packages: 'Package Catalog Report',
  destination: 'Destination-wise Booking Report',
  monthly: 'Month-wise Booking Report',
  program: 'Program-wise Customer Report',
  date_range: 'Date-range Booking Report',
  payments: 'Payment Collection Report',
  outstanding: 'Outstanding Balance Report',
  gst_collection: 'GST Collection Report',
  gst_pending: 'GST Pending Report',
  completed: 'Completed Programs Report',
};

function formatCurrencyStr(n: number): string {
  return `INR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

exportsRouter.get(
  '/:format',
  validateQuery(exportFilterSchema),
  asyncHandler(async (req, res) => {
    const rawFormat = String(req.params.format ?? 'csv').toLowerCase();
    const format = ['csv', 'xlsx', 'pdf'].includes(rawFormat) ? rawFormat : 'csv';
    const queryObj = req.query as unknown as AnalyticsFilters & { reportType?: string };
    const rawReportType = queryObj.reportType ?? 'bookings';
    const reportType = Object.prototype.hasOwnProperty.call(reportTitleMap, rawReportType)
      ? rawReportType
      : 'bookings';
    const title = reportTitleMap[reportType] ?? 'T2 Adventures Report';

    const filters: AnalyticsFilters = { ...queryObj };

    // Report-specific preset constraints merged with user filters
    if (reportType === 'outstanding') filters.hasOutstanding = 'true';
    if (reportType === 'completed') filters.programStatus = 'completed';
    if (reportType === 'gst_collection') filters.gstStatus = 'paid';
    if (reportType === 'gst_pending') filters.gstStatus = 'pending';

    if (reportType === 'packages') {
      const supabase = getSupabaseAdmin();
      const { data: pkgs, error } = await supabase
        .from('packages')
        .select('id, name, destination, duration_days, duration_nights, status, created_at, package_categories(id), package_departures(id)')
        .order('created_at', { ascending: false });
      if (error) throw error;

      const pkgCols: ExportColumn<Record<string, unknown>>[] = [
        { header: 'Package Name', key: 'name', width: 28, value: (r) => String(r.name ?? '') },
        { header: 'Destination', key: 'destination', width: 18, value: (r) => String(r.destination ?? '') },
        { header: 'Days', key: 'days', width: 8, value: (r) => Number(r.duration_days ?? 0), numeric: true },
        { header: 'Nights', key: 'nights', width: 8, value: (r) => Number(r.duration_nights ?? 0), numeric: true },
        { header: 'Status', key: 'status', width: 12, value: (r) => String(r.status ?? '') },
        { header: 'Categories', key: 'cats', width: 12, value: (r) => (Array.isArray(r.package_categories) ? r.package_categories.length : 0), numeric: true },
        { header: 'Departures', key: 'deps', width: 12, value: (r) => (Array.isArray(r.package_departures) ? r.package_departures.length : 0), numeric: true },
        { header: 'Created Date', key: 'created', width: 14, value: (r) => String(r.created_at ?? '').slice(0, 10) },
      ];

      const stamp = new Date().toISOString().slice(0, 10);
      const filename = sanitizeDownloadFilename(`t2-packages-${stamp}.${format}`);
      let buffer: Buffer;
      if (format === 'xlsx') {
        buffer = await buildXlsxBuffer(title, `Exported ${stamp}`, pkgCols, pkgs ?? []);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else if (format === 'pdf') {
        buffer = await buildSummaryPdfBuffer({
          title,
          subtitle: `All packages exported on ${stamp}`,
          summary: [
            { label: 'Total Packages', value: String((pkgs ?? []).length) },
            { label: 'Active Packages', value: String((pkgs ?? []).filter((p) => p.status === 'active').length) },
          ],
          headers: ['Name', 'Destination', 'Days/Nights', 'Status', 'Categories', 'Departures', 'Created'],
          rows: (pkgs ?? []).map((r) => [
            String(r.name ?? ''),
            String(r.destination ?? ''),
            `${r.duration_days ?? 0}D/${r.duration_nights ?? 0}N`,
            String(r.status ?? ''),
            String(Array.isArray(r.package_categories) ? r.package_categories.length : 0),
            String(Array.isArray(r.package_departures) ? r.package_departures.length : 0),
            String(r.created_at ?? '').slice(0, 10),
          ]),
        });
        res.setHeader('Content-Type', 'application/pdf');
      } else {
        buffer = buildCsvBuffer(pkgCols, pkgs ?? []);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
      return;
    }

    const result = await queryFilteredAnalytics(filters, { paginate: false });
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = sanitizeDownloadFilename(`t2-${reportType}-${stamp}.${format}`);
    const subtitle = `Filtered records: ${result.total}  |  Generated: ${stamp}  |  Exported by: ${req.authUser!.fullName}`;

    await writeAuditLog({
      actor: req.authUser!,
      action: 'REPORT_EXPORTED',
      entityType: 'export',
      metadata: {
        format,
        reportType,
        rowCount: result.total,
      },
    });

    if (format === 'xlsx') {
      const buffer = await buildXlsxBuffer(
        'Bookings Export',
        subtitle,
        bookingColumns,
        result.items
      );
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
      return;
    }

    if (format === 'pdf') {
      const buffer = await buildSummaryPdfBuffer({
        title,
        subtitle,
        summary: [
          { label: 'Customers', value: String(result.summary.totalCustomers) },
          { label: 'Bookings', value: String(result.summary.totalBookings) },
          { label: 'Passengers', value: String(result.summary.totalPassengers) },
          { label: 'Package Value', value: formatCurrencyStr(result.summary.totalPackageValue) },
          { label: 'Received', value: formatCurrencyStr(result.summary.totalAdvanceReceived) },
          { label: 'Outstanding', value: formatCurrencyStr(result.summary.outstandingBalance) },
          { label: 'Upcoming', value: String(result.summary.upcomingPrograms) },
          { label: 'Completed', value: String(result.summary.completedPrograms) },
          { label: 'GST Collected', value: formatCurrencyStr(result.summary.totalGstCollected) },
          { label: 'GST Pending', value: formatCurrencyStr(result.summary.totalGstPending) },
        ],
        headers: [
          'Booking ID',
          'Customer',
          'Mobile',
          'Destination',
          'Package',
          'Category',
          'Travel Dates',
          'Pax',
          'Value',
          'Received',
          'Balance',
          'Status',
        ],
        rows: result.items.map((r) => [
          r.bookingCode,
          r.customerName || '—',
          r.primaryMobile || '—',
          r.destination || '—',
          r.packageName || '—',
          r.categoryName || '—',
          r.travelStart ? `${r.travelStart}${r.travelEnd ? ` - ${r.travelEnd}` : ''}` : '—',
          String(r.numberOfPersons),
          r.finalAgreedAmount.toFixed(2),
          r.netReceived.toFixed(2),
          r.outstandingBalance.toFixed(2),
          `${r.bookingStatus}/${r.programStatus}`,
        ]),
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
      return;
    }

    const csvBuffer = buildCsvBuffer(bookingColumns, result.items);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvBuffer);
  })
);
