import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { sanitizeSpreadsheetCell, toSafeCsvCell } from './sanitize';

const T2_LOGO_PATH = path.resolve(__dirname, '../../assets/t2-logo.png');

function tryLoadLogoBuffer(): Buffer | null {
  try {
    if (fs.existsSync(T2_LOGO_PATH)) {
      return fs.readFileSync(T2_LOGO_PATH);
    }
  } catch {
    // ignore missing logo asset gracefully
  }
  return null;
}

export interface ExportColumn<T> {
  header: string;
  key: string;
  width?: number;
  value: (row: T) => string | number | boolean | null | undefined;
  numeric?: boolean;
}

/**
 * Generates an Excel-compatible UTF-8 CSV (with BOM for Excel) where every cell
 * is neutralized against formula injection.
 */
export function buildCsvBuffer<T>(columns: ExportColumn<T>[], rows: T[]): Buffer {
  const headerLine = columns.map((c) => toSafeCsvCell(c.header)).join(',');
  const dataLines = rows.map((row) =>
    columns
      .map((col) => {
        const val = col.value(row);
        if (col.numeric && typeof val === 'number' && Number.isFinite(val)) {
          return String(val);
        }
        return toSafeCsvCell(val);
      })
      .join(',')
  );
  const content = `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
  return Buffer.from(content, 'utf8');
}

/**
 * Generates an XLSX workbook via ExcelJS.
 * All text cells are forced to literal strings with formula-prefix neutralization.
 */
export async function buildXlsxBuffer<T>(
  sheetTitle: string,
  subtitle: string,
  columns: ExportColumn<T>[],
  rows: T[],
  summaryPairs?: Array<{ label: string; value: string | number }>
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'T2 Adventures OMS';
  workbook.created = new Date();

  const safeSheetName = sheetTitle.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report';
  const sheet = workbook.addWorksheet(safeSheetName);

  // Title banner
  sheet.mergeCells(1, 1, 1, Math.max(columns.length, 1));
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = sanitizeSpreadsheetCell(`T2 Adventures — ${sheetTitle}`);
  titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE51A35' },
  };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(1).height = 28;

  sheet.mergeCells(2, 1, 2, Math.max(columns.length, 1));
  const subCell = sheet.getCell(2, 1);
  subCell.value = sanitizeSpreadsheetCell(subtitle);
  subCell.font = { italic: true, size: 10, color: { argb: 'FF424242' } };

  let currentRow = 4;
  if (summaryPairs && summaryPairs.length > 0) {
    for (const pair of summaryPairs) {
      const r = sheet.getRow(currentRow);
      r.getCell(1).value = sanitizeSpreadsheetCell(pair.label);
      r.getCell(1).font = { bold: true, size: 10 };
      if (typeof pair.value === 'number' && Number.isFinite(pair.value)) {
        r.getCell(2).value = pair.value;
      } else {
        r.getCell(2).value = sanitizeSpreadsheetCell(pair.value);
      }
      currentRow += 1;
    }
    currentRow += 1;
  }

  // Table headers
  const headerRow = sheet.getRow(currentRow);
  columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = sanitizeSpreadsheetCell(col.header);
    cell.font = { bold: true, color: { argb: 'FF212121' }, size: 10 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF7F7F7' },
    };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FFD6D6D6' } },
    };
    sheet.getColumn(idx + 1).width = col.width ?? 18;
  });
  currentRow += 1;

  // Data rows
  for (const row of rows) {
    const r = sheet.getRow(currentRow);
    columns.forEach((col, idx) => {
      const val = col.value(row);
      const cell = r.getCell(idx + 1);
      if (col.numeric && typeof val === 'number' && Number.isFinite(val)) {
        cell.value = val;
        cell.numFmt = '#,##0.00';
      } else {
        cell.value = sanitizeSpreadsheetCell(val);
      }
      cell.font = { size: 9.5 };
    });
    currentRow += 1;
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Generates a summary report PDF programmatically using pdfkit (no HTML rendering).
 */
export async function buildSummaryPdfBuffer(opts: {
  title: string;
  subtitle: string;
  summary: Array<{ label: string; value: string }>;
  headers: string[];
  rows: string[][];
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 32,
      info: {
        Title: `T2 Adventures — ${opts.title}`,
        Author: 'T2 Adventures OMS',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header bar
    doc.rect(32, 28, 778, 42).fill('#e51a35');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16).text('T2 ADVENTURES', 46, 36);
    doc.font('Helvetica').fontSize(10).text(opts.title, 46, 54);
    doc.fontSize(8.5).text(`Generated: ${new Date().toLocaleString('en-IN')}`, 620, 44, {
      width: 175,
      align: 'right',
    });

    doc.fillColor('#424242').fontSize(9).text(opts.subtitle, 32, 80, { width: 778 });

    // Summary metrics grid
    let sx = 32;
    let sy = 98;
    const cardW = 148;
    const cardH = 38;
    opts.summary.slice(0, 10).forEach((item, idx) => {
      if (idx === 5) {
        sx = 32;
        sy += cardH + 6;
      }
      doc.roundedRect(sx, sy, cardW, cardH, 4).fillAndStroke('#f7f7f7', '#e0e0e0');
      doc.fillColor('#757575').font('Helvetica').fontSize(7.5).text(item.label, sx + 8, sy + 7, { width: cardW - 16 });
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(11).text(item.value, sx + 8, sy + 19, { width: cardW - 16 });
      sx += cardW + 9;
    });

    let ty = sy + cardH + 18;
    const colCount = Math.max(opts.headers.length, 1);
    const colW = Math.floor(778 / colCount);

    const drawHeader = () => {
      doc.rect(32, ty, 778, 18).fill('#212121');
      opts.headers.forEach((h, i) => {
        doc
          .fillColor('#ffffff')
          .font('Helvetica-Bold')
          .fontSize(7)
          .text(h, 35 + i * colW, ty + 5, { width: colW - 6, ellipsis: true, lineBreak: false });
      });
      ty += 20;
    };

    drawHeader();

    for (const [rowIdx, row] of opts.rows.entries()) {
      if (ty > 540) {
        doc.addPage();
        ty = 34;
        drawHeader();
      }
      if (rowIdx % 2 === 1) {
        doc.rect(32, ty - 2, 778, 15).fill('#fafafa');
      }
      row.forEach((cell, i) => {
        doc
          .fillColor('#212121')
          .font('Helvetica')
          .fontSize(6.8)
          .text(String(cell ?? '').slice(0, 60), 35 + i * colW, ty + 1, {
            width: colW - 6,
            ellipsis: true,
            lineBreak: false,
          });
      });
      ty += 15;
    }

    doc.fillColor('#9e9e9e').fontSize(7.5).text(
      `Total rows: ${opts.rows.length} — Internal T2 Adventures Report`,
      32,
      doc.page.height - 24,
      { width: 778, align: 'center' }
    );

    doc.end();
  });
}

export interface PaymentReceiptSnapshot {
  receiptNumber: string;
  bookingCode: string;
  customerName: string;
  customerPhone: string;
  destination: string;
  packageName: string;
  categoryName: string;
  travelDates: string;
  paymentType: string;
  paymentAmount: number;
  paymentDate: string;
  paymentMethod: string;
  transactionReference: string;
  paymentNotes: string;
  totalPackageAmount: number;
  totalReceived: number;
  outstandingBalance: number;
  previousPayments: Array<{
    date: string;
    type: string;
    method: string;
    reference: string;
    amount: number;
  }>;
  gst?: {
    applicable: boolean;
    percentage: number;
    amount: number;
    paid: number;
    outstanding: number;
    gstin: string;
    invoiceRef: string;
    status: string;
  } | null;
  generatedAt: string;
  generatedByName: string;
}

function formatInrPlain(amount: number): string {
  return `INR ${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Generates an official Payment Receipt PDF (explicitly labeled as a payment receipt,
 * NOT a GST tax invoice).
 */
export async function buildReceiptPdfBuffer(snapshot: PaymentReceiptSnapshot): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      info: {
        Title: `Payment Receipt ${snapshot.receiptNumber} — T2 Adventures`,
        Author: 'T2 Adventures',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Top brand header
    const receiptLogo = tryLoadLogoBuffer();
    doc.rect(0, 0, doc.page.width, 86).fill('#e51a35');
    if (receiptLogo) {
      doc.roundedRect(40, 14, 58, 58, 6).fill('#ffffff');
      doc.image(receiptLogo, 43, 17, { fit: [52, 52], align: 'center', valign: 'center' });
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text('T2 ADVENTURES', 110, 26);
      doc.font('Helvetica').fontSize(10).text('Travel & Adventure Operations', 110, 51);
    } else {
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text('T2 ADVENTURES', 40, 24);
      doc.font('Helvetica').fontSize(10).text('Travel & Adventure Operations', 40, 52);
    }

    doc.font('Helvetica-Bold').fontSize(13).text('PAYMENT RECEIPT', 360, 26, { width: 195, align: 'right' });
    doc.font('Helvetica').fontSize(9).text(`Receipt No: ${snapshot.receiptNumber}`, 360, 46, { width: 195, align: 'right' });
    doc.text(`Date: ${snapshot.generatedAt}`, 360, 60, { width: 195, align: 'right' });

    // Notice banner (explicitly NOT a GST tax invoice)
    doc.roundedRect(40, 102, 515, 22, 4).fill('#fef3c7');
    doc
      .fillColor('#92400e')
      .font('Helvetica-Bold')
      .fontSize(8)
      .text(
        'NOTE: This document is a Payment Receipt acknowledging funds received. It is not a GST Tax Invoice.',
        50,
        109,
        { width: 495, align: 'center' }
      );

    // Customer & Booking Info
    let y = 140;
    doc.fillColor('#212121').font('Helvetica-Bold').fontSize(10.5).text('Booking & Customer Details', 40, y);
    y += 18;
    doc.moveTo(40, y).lineTo(555, y).strokeColor('#e0e0e0').stroke();
    y += 10;

    const leftPairs: Array<[string, string]> = [
      ['Customer Name', snapshot.customerName || '—'],
      ['Contact Number', snapshot.customerPhone || '—'],
      ['Booking ID', snapshot.bookingCode],
      ['Destination', snapshot.destination || '—'],
    ];
    const rightPairs: Array<[string, string]> = [
      ['Package', snapshot.packageName || '—'],
      ['Category', snapshot.categoryName || '—'],
      ['Travel Dates', snapshot.travelDates || '—'],
      ['Recorded By', snapshot.generatedByName || '—'],
    ];

    leftPairs.forEach(([k, v], i) => {
      const rowY = y + i * 18;
      doc.fillColor('#757575').font('Helvetica').fontSize(8.5).text(k, 40, rowY, { width: 95 });
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(9).text(v, 138, rowY, { width: 155, ellipsis: true });
    });
    rightPairs.forEach(([k, v], i) => {
      const rowY = y + i * 18;
      doc.fillColor('#757575').font('Helvetica').fontSize(8.5).text(k, 305, rowY, { width: 85 });
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(9).text(v, 392, rowY, { width: 163, ellipsis: true });
    });

    y += 86;

    // This Payment Highlight Box
    doc.roundedRect(40, y, 515, 72, 6).fillAndStroke('#f7f7f7', '#dc354b');
    doc.fillColor('#757575').font('Helvetica').fontSize(8.5).text('PAYMENT RECEIVED (THIS RECEIPT)', 56, y + 12);
    doc.fillColor('#e51a35').font('Helvetica-Bold').fontSize(20).text(formatInrPlain(snapshot.paymentAmount), 56, y + 26);
    doc.fillColor('#424242').font('Helvetica').fontSize(8.5).text(
      `Type: ${snapshot.paymentType}   |   Method: ${snapshot.paymentMethod}   |   Date: ${snapshot.paymentDate}`,
      56,
      y + 52
    );
    if (snapshot.transactionReference) {
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(8.5).text(
        `Ref: ${snapshot.transactionReference}`,
        320,
        y + 30,
        { width: 220, align: 'right' }
      );
    }

    y += 90;

    // Financial Summary
    doc.fillColor('#212121').font('Helvetica-Bold').fontSize(10.5).text('Account Summary', 40, y);
    y += 16;
    const summaryRows: Array<[string, string, boolean]> = [
      ['Total Agreed Package Amount', formatInrPlain(snapshot.totalPackageAmount), false],
      ['Total Received to Date (net)', formatInrPlain(snapshot.totalReceived), false],
      ['Outstanding Balance', formatInrPlain(snapshot.outstandingBalance), true],
    ];
    summaryRows.forEach(([label, val, bold]) => {
      doc.rect(40, y, 515, 22).fill(bold ? '#fff1f2' : '#ffffff');
      doc.fillColor('#212121').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).text(label, 52, y + 6);
      doc
        .fillColor(bold ? '#e51a35' : '#212121')
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .text(val, 360, y + 6, { width: 185, align: 'right' });
      y += 22;
    });

    // Previous Payment History
    if (snapshot.previousPayments.length > 0) {
      y += 16;
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(10.5).text('Payment History', 40, y);
      y += 16;
      doc.rect(40, y, 515, 18).fill('#212121');
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8);
      doc.text('Date', 48, y + 5);
      doc.text('Type', 130, y + 5);
      doc.text('Method', 220, y + 5);
      doc.text('Reference', 310, y + 5);
      doc.text('Amount', 450, y + 5, { width: 95, align: 'right' });
      y += 18;
      snapshot.previousPayments.slice(0, 12).forEach((p, idx) => {
        if (idx % 2 === 1) doc.rect(40, y, 515, 17).fill('#fafafa');
        doc.fillColor('#212121').font('Helvetica').fontSize(8);
        doc.text(p.date, 48, y + 4);
        doc.text(p.type, 130, y + 4);
        doc.text(p.method, 220, y + 4);
        doc.text(p.reference || '—', 310, y + 4, { width: 135, ellipsis: true });
        doc.text(formatInrPlain(p.amount), 450, y + 4, { width: 95, align: 'right' });
        y += 17;
      });
    }

    // GST section if applicable
    if (snapshot.gst && snapshot.gst.applicable) {
      y += 18;
      doc.roundedRect(40, y, 515, 52, 4).fillAndStroke('#f7f7f7', '#e0e0e0');
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(9.5).text('GST Summary (Tracked Separately)', 52, y + 8);
      doc.fillColor('#424242').font('Helvetica').fontSize(8.5).text(
        `Rate: ${snapshot.gst.percentage}%  |  GST Amount: ${formatInrPlain(snapshot.gst.amount)}  |  Paid: ${formatInrPlain(snapshot.gst.paid)}  |  Outstanding: ${formatInrPlain(snapshot.gst.outstanding)}`,
        52,
        y + 24
      );
      doc.text(
        `Status: ${snapshot.gst.status}${snapshot.gst.gstin ? `  |  GSTIN: ${snapshot.gst.gstin}` : ''}${snapshot.gst.invoiceRef ? `  |  Invoice Ref: ${snapshot.gst.invoiceRef}` : ''}`,
        52,
        y + 37
      );
    }

    if (snapshot.paymentNotes) {
      y += 66;
      if (y < 720) {
        doc.fillColor('#757575').font('Helvetica-Bold').fontSize(8.5).text('Notes:', 40, y);
        doc.fillColor('#424242').font('Helvetica').fontSize(8.5).text(snapshot.paymentNotes, 40, y + 12, { width: 515 });
      }
    }

    doc.fillColor('#9e9e9e').font('Helvetica').fontSize(8).text(
      'Thank you for choosing T2 Adventures! This is a system-generated payment receipt.',
      40,
      doc.page.height - 46,
      { width: 515, align: 'center' }
    );

    doc.end();
  });
}

export interface BookingInvoiceData {
  invoiceNumber: string;
  bookingCode: string;
  issueDate: string;
  customerCode: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerType: string;
  numberOfPersons: number;
  packageName: string;
  destination: string;
  categoryName: string;
  pricingUnit: string;
  durationLabel: string;
  travelDates: string;
  unitPrice: number;
  packageAmount: number;
  discountAmount: number;
  finalAgreedAmount: number;
  totalReceived: number;
  outstandingBalance: number;
  paymentStatus: string;
  description: string;
  payments: Array<{
    date: string;
    type: string;
    method: string;
    reference: string;
    amount: number;
  }>;
}

/**
 * Generates an executive-grade Booking Invoice PDF using pdfkit (no HTML rendering).
 */
export async function buildInvoicePdfBuffer(inv: BookingInvoiceData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      info: {
        Title: `Invoice ${inv.invoiceNumber} — T2 Adventures`,
        Author: 'T2 Adventures',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width;
    const contentW = pageW - 80; // 515

    // Dark slate CRM letterhead with crimson accent rule
    const invoiceLogo = tryLoadLogoBuffer();
    doc.rect(0, 0, pageW, 92).fill('#1d2430');
    doc.rect(0, 92, pageW, 4).fill('#e51a35');

    if (invoiceLogo) {
      doc.roundedRect(40, 16, 60, 60, 6).fill('#ffffff');
      doc.image(invoiceLogo, 43, 19, { fit: [54, 54], align: 'center', valign: 'center' });
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text('T2 ADVENTURES', 112, 26);
      doc.fillColor('#cbd3df').font('Helvetica').fontSize(9.5).text('Curated Travel & Adventure Experiences', 112, 51);
      doc.fillColor('#8e98a8').font('Helvetica').fontSize(8.5).text('GST-inclusive package billing', 112, 65);
    } else {
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text('T2 ADVENTURES', 40, 26);
      doc.fillColor('#cbd3df').font('Helvetica').fontSize(9.5).text('Curated Travel & Adventure Experiences', 40, 54);
      doc.fillColor('#8e98a8').font('Helvetica').fontSize(8.5).text('GST-inclusive package billing', 40, 68);
    }

    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15).text('INVOICE', 360, 26, { width: 195, align: 'right' });
    doc.fillColor('#cbd3df').font('Helvetica').fontSize(9).text(`Booking ID: ${inv.bookingCode}`, 360, 48, { width: 195, align: 'right' });
    doc.text(`Issue Date: ${inv.issueDate}`, 360, 62, { width: 195, align: 'right' });

    // Paid / Pending status pill
    const isPaid = inv.outstandingBalance <= 0 && inv.finalAgreedAmount > 0;
    const badgeColor = isPaid ? '#157347' : inv.totalReceived > 0 ? '#9a5804' : '#b42318';
    const badgeBg = isPaid ? '#eefaf2' : inv.totalReceived > 0 ? '#fef7e6' : '#fef1f2';
    const badgeLabel = isPaid ? 'FULLY PAID' : inv.totalReceived > 0 ? 'PARTIALLY PAID' : 'PAYMENT PENDING';
    doc.roundedRect(435, 110, 120, 20, 10).fill(badgeBg);
    doc.fillColor(badgeColor).font('Helvetica-Bold').fontSize(8).text(badgeLabel, 435, 116, { width: 120, align: 'center' });

    // Billed To & Trip Summary
    let y = 112;
    doc.fillColor('#6b7280').font('Helvetica-Bold').fontSize(8).text('BILLED TO', 40, y);
    y += 14;
    doc.fillColor('#212121').font('Helvetica-Bold').fontSize(12).text(inv.customerName || 'Valued Guest', 40, y, { width: 250 });
    y += 17;
    doc.fillColor('#525866').font('Helvetica').fontSize(9);
    if (inv.customerCode) { doc.text(`Customer ID: ${inv.customerCode}`, 40, y); y += 13; }
    if (inv.customerPhone) { doc.text(`Phone: ${inv.customerPhone}`, 40, y); y += 13; }
    if (inv.customerEmail) { doc.text(`Email: ${inv.customerEmail}`, 40, y); y += 13; }
    doc.text(`Group Type: ${(inv.customerType || 'solo').toUpperCase()}   |   Pax: ${inv.numberOfPersons}`, 40, y);

    // Trip details box on right
    const tripBoxY = 140;
    doc.roundedRect(310, tripBoxY, 245, 76, 6).fillAndStroke('#f8f9fb', '#e2e5ea');
    doc.fillColor('#6b7280').font('Helvetica-Bold').fontSize(7.5).text('TRIP SUMMARY', 324, tripBoxY + 10);
    const tripRows: Array<[string, string]> = [
      ['Destination', inv.destination || '—'],
      ['Travel Dates', inv.travelDates || '—'],
      ['Duration', inv.durationLabel || '—'],
    ];
    tripRows.forEach(([k, v], i) => {
      const ry = tripBoxY + 25 + i * 16;
      doc.fillColor('#6b7280').font('Helvetica').fontSize(8.5).text(k, 324, ry, { width: 70 });
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(8.5).text(v, 398, ry, { width: 145, ellipsis: true, align: 'right' });
    });

    // Line items table
    y = Math.max(y + 28, tripBoxY + 94);
    doc.rect(40, y, contentW, 24).fill('#1d2430');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
    doc.text('Package & Category', 52, y + 8, { width: 220 });
    doc.text('Pax', 280, y + 8, { width: 45, align: 'right' });
    doc.text('Unit Rate', 335, y + 8, { width: 95, align: 'right' });
    doc.text('Amount', 440, y + 8, { width: 103, align: 'right' });
    y += 24;

    doc.rect(40, y, contentW, 42).fillAndStroke('#ffffff', '#e2e5ea');
    doc.fillColor('#212121').font('Helvetica-Bold').fontSize(10).text(inv.packageName || 'Travel Package', 52, y + 9, { width: 225, ellipsis: true });
    doc.fillColor('#6b7280').font('Helvetica').fontSize(8.5).text(
      `${inv.categoryName || 'Standard'}${inv.pricingUnit ? ` (${inv.pricingUnit.replace(/_/g, ' ')})` : ''}`,
      52,
      y + 24,
      { width: 225 }
    );
    doc.fillColor('#212121').font('Helvetica').fontSize(9.5).text(String(inv.numberOfPersons), 280, y + 15, { width: 45, align: 'right' });
    doc.text(formatInrPlain(inv.unitPrice), 335, y + 15, { width: 95, align: 'right' });
    doc.font('Helvetica-Bold').text(formatInrPlain(inv.packageAmount), 440, y + 15, { width: 103, align: 'right' });
    y += 54;

    // Totals block on right
    const totX = 330;
    const totW = 225;
    const addTotalLine = (label: string, value: string, opts?: { bold?: boolean; highlight?: boolean; color?: string }) => {
      if (opts?.highlight) {
        doc.roundedRect(totX, y - 2, totW, 24, 4).fill('#fef2f3');
      }
      doc.fillColor(opts?.bold ? '#212121' : '#525866')
        .font(opts?.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(opts?.highlight ? 10 : 9)
        .text(label, totX + 10, y + 4, { width: 105 });
      doc.fillColor(opts?.color ?? '#212121')
        .font('Helvetica-Bold')
        .fontSize(opts?.highlight ? 10.5 : 9)
        .text(value, totX + 115, y + 4, { width: 100, align: 'right' });
      y += opts?.highlight ? 26 : 19;
    };

    addTotalLine('Subtotal (incl. GST)', formatInrPlain(inv.packageAmount));
    if (inv.discountAmount > 0) {
      addTotalLine('Discount', `- ${formatInrPlain(inv.discountAmount)}`, { color: '#157347' });
    }
    doc.moveTo(totX + 10, y).lineTo(totX + totW - 10, y).strokeColor('#e2e5ea').stroke();
    y += 5;
    addTotalLine('Final Agreed Total', formatInrPlain(inv.finalAgreedAmount), { bold: true });
    addTotalLine('Amount Received', formatInrPlain(inv.totalReceived), { bold: true, color: '#157347' });
    addTotalLine('Balance Due', formatInrPlain(inv.outstandingBalance), {
      bold: true,
      highlight: true,
      color: inv.outstandingBalance > 0 ? '#e51a35' : '#157347',
    });

    // Payment History Table
    if (inv.payments.length > 0) {
      y += 18;
      doc.fillColor('#212121').font('Helvetica-Bold').fontSize(10.5).text('Payment History', 40, y);
      y += 16;
      doc.rect(40, y, contentW, 20).fill('#f3f4f6');
      doc.fillColor('#525866').font('Helvetica-Bold').fontSize(8);
      doc.text('Date', 50, y + 6);
      doc.text('Type', 135, y + 6);
      doc.text('Method', 225, y + 6);
      doc.text('Reference', 315, y + 6);
      doc.text('Amount', 445, y + 6, { width: 100, align: 'right' });
      y += 20;

      inv.payments.slice(0, 12).forEach((p, idx) => {
        if (y > 700) {
          doc.addPage();
          y = 40;
        }
        if (idx % 2 === 1) doc.rect(40, y, contentW, 18).fill('#fafafa');
        doc.fillColor('#212121').font('Helvetica').fontSize(8.5);
        doc.text(p.date, 50, y + 5);
        doc.text(p.type.charAt(0).toUpperCase() + p.type.slice(1), 135, y + 5);
        doc.text(p.method.replace(/_/g, ' ').toUpperCase(), 225, y + 5);
        doc.text(p.reference || '—', 315, y + 5, { width: 125, ellipsis: true });
        doc.font('Helvetica-Bold').text(
          p.type === 'refund' ? `- ${formatInrPlain(p.amount)}` : formatInrPlain(p.amount),
          445,
          y + 5,
          { width: 100, align: 'right' }
        );
        y += 18;
      });
    }

    if (inv.description && y < 680) {
      y += 18;
      doc.fillColor('#6b7280').font('Helvetica-Bold').fontSize(8.5).text('Notes', 40, y);
      y += 13;
      doc.fillColor('#3d4350').font('Helvetica').fontSize(8.5).text(inv.description, 40, y, { width: contentW });
    }

    // Footer
    doc.moveTo(40, doc.page.height - 62).lineTo(pageW - 40, doc.page.height - 62).strokeColor('#e2e5ea').stroke();
    doc.fillColor('#6b7280').font('Helvetica').fontSize(8).text(
      'Thank you for travelling with T2 Adventures. Please keep this invoice for your booking records.',
      40,
      doc.page.height - 50,
      { width: contentW, align: 'center' }
    );
    doc.fillColor('#9aa2b1').fontSize(7.5).text(
      'This is a computer-generated booking invoice. Package amounts include applicable GST as configured.',
      40,
      doc.page.height - 37,
      { width: contentW, align: 'center' }
    );

    doc.end();
  });
}
