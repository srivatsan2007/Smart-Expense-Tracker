'use strict';

// UPI transaction reports: one pure data builder + CSV / Excel / PDF renderers.
// Figures are based ONLY on what the user recorded; the PDF/Excel say so explicitly.
// pdfkit / exceljs are required lazily so the data builder and CSV stay testable without them.

const { filterRecords, summarize } = require('./upiService');
const { monthKeyOfDate, labelOfKey } = require('../monthUtils');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const NOTICE = 'Based on references and receipts entered by the account holder. RupeeRise has not verified these payments with any bank or UPI network.';

// A cell starting with = + - @ (or tab/CR) can run as a formula when opened in Excel/Sheets.
// Prefix a quote so user-typed text (notes, names) stays inert.
const neutralize = (v) => {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
};

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  const s = String(neutralize(typeof v === 'number' ? v : String(v)));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const toCsv = (columns, rows) =>
  [columns.map((c) => csvCell(c.header)).join(','), ...rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(','))].join('\r\n');

const fmtDateTime = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
};

const STATUS_LABEL = { success: 'Success', pending: 'Pending', failed: 'Failed' };

const buildReport = (records, { from, to, now = new Date() } = {}) => {
  const scoped = filterRecords(records, { from, to });
  const totals = summarize(scoped, now);

  const monthly = {};
  const apps = {};
  scoped.forEach(({ data: d }) => {
    if (d.status !== 'success') return; // only completed payments count toward totals
    const key = monthKeyOfDate(d.transactionAt);
    if (key) {
      monthly[key] = monthly[key] || { key, label: labelOfKey(key), paid: 0, received: 0, paidCount: 0, receivedCount: 0 };
      if (d.direction === 'outgoing') { monthly[key].paid += d.amount; monthly[key].paidCount += 1; }
      else { monthly[key].received += d.amount; monthly[key].receivedCount += 1; }
    }
    apps[d.app] = apps[d.app] || { app: d.app, paid: 0, received: 0, count: 0 };
    apps[d.app].count += 1;
    if (d.direction === 'outgoing') apps[d.app].paid += d.amount; else apps[d.app].received += d.amount;
  });

  const rows = scoped
    .sort((a, b) => new Date(b.data.transactionAt) - new Date(a.data.transactionAt))
    .map(({ id, data: d }) => ({
      id,
      dateTime: fmtDateTime(d.transactionAt),
      isoDateTime: d.transactionAt,
      direction: d.direction === 'incoming' ? 'Incoming' : 'Outgoing',
      status: STATUS_LABEL[d.status] || d.status,
      rawStatus: d.status,
      amount: round2(d.amount),
      reference: d.upiRef || '',
      app: d.app,
      counterparty: d.counterparty || '',
      upiId: d.upiId || '',
      category: d.category || '',
      linked: d.linkedType ? (d.linkedType === 'income' ? 'Income' : 'Expense') : 'No',
      attachments: (d.attachments || []).length,
      notes: d.notes || '',
    }));

  const r2 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' && !['count', 'paidCount', 'receivedCount'].includes(k) ? round2(v) : v]));
  return {
    period: { from: from || null, to: to || null },
    generatedAt: now.toISOString(),
    notice: NOTICE,
    totals,
    monthly: Object.values(monthly).sort((a, b) => (a.key < b.key ? 1 : -1)).map(r2),
    byApp: Object.values(apps).sort((a, b) => (b.paid + b.received) - (a.paid + a.received)).map(r2),
    attention: rows.filter((r) => r.rawStatus !== 'success'),
    rows,
  };
};

const ROW_COLUMNS = [
  { header: 'Date & Time (IST)', key: 'dateTime', width: 24 },
  { header: 'Direction', key: 'direction', width: 11 },
  { header: 'Status', key: 'status', width: 10 },
  { header: 'Amount (INR)', key: 'amount', width: 14 },
  { header: 'UPI Reference / UTR', key: 'reference', width: 26 },
  { header: 'UPI App', key: 'app', width: 12 },
  { header: 'Paid To / Received From', key: 'counterparty', width: 26 },
  { header: 'UPI ID', key: 'upiId', width: 24 },
  { header: 'Category', key: 'category', width: 16 },
  { header: 'Linked To', key: 'linked', width: 10 },
  { header: 'Receipts', key: 'attachments', width: 9 },
  { header: 'Notes', key: 'notes', width: 34 },
];

const renderCsv = (report) => toCsv(ROW_COLUMNS, report.rows);

const renderExcel = async (report) => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RupeeRise';
  const head = (ws) => { ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF355E3B' } }; };

  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ header: 'Measure', key: 'k', width: 34 }, { header: 'Value', key: 'v', width: 18 }];
  head(sum);
  const t = report.totals;
  [
    ['Total UPI payments (successful)', t.totalPaid], ['Payments count', t.paidCount],
    ['Total UPI income (successful)', t.totalReceived], ['Income count', t.receivedCount],
    ['Pending (recorded by you)', t.pendingAmount], ['Pending count', t.pendingCount],
    ['Failed (recorded by you)', t.failedAmount], ['Failed count', t.failedCount],
  ].forEach(([k, v]) => sum.addRow({ k, v }));
  sum.addRow({});
  sum.addRow({ k: NOTICE });

  const mon = wb.addWorksheet('Monthly');
  mon.columns = [{ header: 'Month', key: 'label', width: 18 }, { header: 'Paid', key: 'paid', width: 14 }, { header: 'Payments', key: 'paidCount', width: 10 }, { header: 'Received', key: 'received', width: 14 }, { header: 'Receipts', key: 'receivedCount', width: 10 }];
  head(mon); report.monthly.forEach((m) => mon.addRow({ ...m, label: neutralize(m.label) }));

  const app = wb.addWorksheet('By App');
  app.columns = [{ header: 'UPI App', key: 'app', width: 16 }, { header: 'Paid', key: 'paid', width: 14 }, { header: 'Received', key: 'received', width: 14 }, { header: 'Transactions', key: 'count', width: 13 }];
  head(app); report.byApp.forEach((a) => app.addRow(a));

  const att = wb.addWorksheet('Pending & Failed');
  att.columns = ROW_COLUMNS; head(att);
  report.attention.forEach((r) => att.addRow(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, neutralize(v)]))));

  const all = wb.addWorksheet('Transactions');
  all.columns = ROW_COLUMNS; head(all);
  report.rows.forEach((r) => all.addRow(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, neutralize(v)]))));

  return wb.xlsx.writeBuffer();
};

const inr = (n) => `Rs. ${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Streams a PDF into `stream` (an http response). Built-in Helvetica has no ₹ glyph, hence "Rs.".
const renderPdf = (report, stream) => new Promise((resolve, reject) => {
  const PDFDocument = require('pdfkit');
  const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
  doc.on('error', reject); stream.on('finish', resolve); stream.on('error', reject);
  doc.pipe(stream);

  const green = '#355E3B';
  const left = doc.page.margins.left;
  const bottom = () => doc.page.height - doc.page.margins.bottom - 20;
  const ensure = (h) => { if (doc.y + h > bottom()) doc.addPage(); };
  const h2 = (txt) => { ensure(40); doc.moveDown(0.8).fontSize(13).fillColor(green).text(txt).moveDown(0.3).fillColor('#1F3328'); };

  doc.fontSize(20).fillColor(green).text('UPI Transaction Report');
  doc.fontSize(9).fillColor('#647067')
    .text(`Period: ${report.period.from || 'start'} to ${report.period.to || 'today'}   |   Generated: ${fmtDateTime(report.generatedAt)}`)
    .text(report.notice, { width: doc.page.width - 80 });

  h2('Summary');
  const t = report.totals;
  doc.fontSize(10).fillColor('#1F3328')
    .text(`Total UPI payments: ${inr(t.totalPaid)} (${t.paidCount})     Total UPI income: ${inr(t.totalReceived)} (${t.receivedCount})`)
    .text(`Pending (recorded): ${inr(t.pendingAmount)} (${t.pendingCount})     Failed (recorded): ${inr(t.failedAmount)} (${t.failedCount})`);

  h2('Monthly UPI activity');
  report.monthly.slice(0, 18).forEach((m) => { ensure(14); doc.fontSize(9.5).text(`${m.label}:  paid ${inr(m.paid)} (${m.paidCount})   received ${inr(m.received)} (${m.receivedCount})`); });
  if (!report.monthly.length) doc.fontSize(9.5).text('No completed transactions in this period.');

  h2('Payments by UPI app');
  report.byApp.forEach((a) => { ensure(14); doc.fontSize(9.5).text(`${a.app}:  paid ${inr(a.paid)}   received ${inr(a.received)}   (${a.count} transactions)`); });
  if (!report.byApp.length) doc.fontSize(9.5).text('No completed transactions in this period.');

  const table = (title, rows) => {
    h2(title);
    if (!rows.length) { doc.fontSize(9.5).text('None.'); return; }
    const cols = [
      ['Date & Time', 'dateTime', 120], ['Dir.', 'direction', 55], ['Status', 'status', 50], ['Amount', 'amount', 70],
      ['Reference', 'reference', 150], ['App', 'app', 60], ['Counterparty', 'counterparty', 130], ['Linked', 'linked', 45],
    ];
    const drawHead = () => {
      ensure(30); let x = left; const y = doc.y;
      doc.fontSize(8.5).fillColor(green);
      cols.forEach(([label, , w]) => { doc.text(label, x, y, { width: w - 4 }); x += w; });
      doc.moveTo(left, y + 12).lineTo(left + cols.reduce((s, c) => s + c[2], 0), y + 12).strokeColor('#E0E8DC').stroke();
      doc.y = y + 16; doc.fillColor('#1F3328');
    };
    drawHead();
    rows.forEach((r) => {
      if (doc.y + 14 > bottom()) { doc.addPage(); drawHead(); }
      let x = left; const y = doc.y;
      doc.fontSize(8);
      cols.forEach(([, key, w]) => {
        const val = key === 'amount' ? inr(r.amount) : String(r[key] ?? '');
        doc.text(val, x, y, { width: w - 4, height: 11, ellipsis: true, lineBreak: false });
        x += w;
      });
      doc.y = y + 13;
    });
  };
  table('Pending and failed transactions (as recorded by you)', report.attention);
  table('Transaction reference details', report.rows);
  doc.end();
});

module.exports = { buildReport, renderCsv, renderExcel, renderPdf, toCsv, neutralize, ROW_COLUMNS, NOTICE };
